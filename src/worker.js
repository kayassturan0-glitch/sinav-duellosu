const GAME_DURATION = 60;      // Maç süresi (saniye)
const COUNTDOWN_SECONDS = 5;   // Hazırım sonrası pozisyon alma süresi
const MIN_REP_INTERVAL = 0.30; // Çift sayım ve hız hilesi koruması (saniye)
const ONLINE_TTL = 35;         // Ana ekrandaki aktif kullanıcı zaman aşımı
const QUEUE_TTL = 14;          // Eşleşme bekleyenlerin zaman aşımı
const ROOM_IDLE_TTL = 18;      // Odadaki oyuncunun kopma zaman aşımı

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  "Pragma": "no-cache",
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: JSON_HEADERS,
  });
}

function sanitizeName(raw) {
  const name = String(raw ?? "").trim();
  if (!name) return "Sporcu";
  return Array.from(name).slice(0, 18).join("");
}

function isValidId(id, prefix) {
  if (typeof id !== "string" || !id.startsWith(prefix)) return false;
  const rest = id.slice(prefix.length);
  return /^[a-zA-Z0-9_]{6,40}$/.test(rest);
}

function newId(prefix) {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  let hex = "";
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, "0");
  }
  return prefix + hex;
}

function rowToRoom(r) {
  if (!r) return null;
  const p1 = r.p1_id;
  const p2 = r.p2_id;
  return {
    id: r.id,
    players: [p1, p2],
    names: { [p1]: r.p1_name, [p2]: r.p2_name },
    uids: { [p1]: r.p1_uid, [p2]: r.p2_uid },
    camera: { [p1]: r.p1_cam, [p2]: r.p2_cam },
    ready: { [p1]: Boolean(r.p1_ready), [p2]: Boolean(r.p2_ready) },
    scores: { [p1]: Number(r.p1_score || 0), [p2]: Number(r.p2_score || 0) },
    last_rep_at: { [p1]: Number(r.p1_last_rep || 0), [p2]: Number(r.p2_last_rep || 0) },
    last_seen: { [p1]: Number(r.p1_last_seen || 0), [p2]: Number(r.p2_last_seen || 0) },
    state: r.state,
    duration: Number(r.duration || GAME_DURATION),
    match_start: Number(r.match_start || 0),
    match_end: Number(r.match_end || 0),
    winner_id: r.winner_id || null,
    is_draw: Boolean(r.is_draw),
    reason: r.reason || null,
    recorded: Boolean(r.recorded),
    updated_at: Number(r.updated_at || 0),
  };
}

async function getRoomById(db, roomId) {
  if (!roomId) return null;
  return await db.prepare("SELECT * FROM rooms WHERE id = ?").bind(roomId).first();
}

async function getCounts(db) {
  const row = await db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM online_users) AS online_count,
        (SELECT COUNT(*) FROM match_queue) AS waiting_count`
    )
    .first();
  return {
    onlineCount: Number(row?.online_count ?? 0),
    waitingCount: Number(row?.waiting_count ?? 0),
  };
}

async function readScoreboardRows(db, limit = 25) {
  const { results } = await db
    .prepare(
      `SELECT display_name, wins, losses, draws, total_pushups, best_round, matches_played, updated_at
       FROM scoreboard
       ORDER BY wins DESC, total_pushups DESC, best_round DESC, draws DESC
       LIMIT ?`
    )
    .bind(limit)
    .all();

  return (results || []).map((row) => ({
    display_name: row.display_name,
    wins: Number(row.wins || 0),
    losses: Number(row.losses || 0),
    draws: Number(row.draws || 0),
    total_pushups: Number(row.total_pushups || 0),
    best_round: Number(row.best_round || 0),
    matches_played: Number(row.matches_played || 0),
    updated_at: row.updated_at,
  }));
}

async function recordMatchToScoreboard(
  db,
  p1Uid,
  p1Name,
  p1Score,
  p2Uid,
  p2Name,
  p2Score,
  winnerIndex
) {
  const entries = [
    [p1Uid, p1Name, p1Score, winnerIndex === 1 ? 1 : 0, winnerIndex === 2 ? 1 : 0, winnerIndex === null ? 1 : 0],
    [p2Uid, p2Name, p2Score, winnerIndex === 2 ? 1 : 0, winnerIndex === 1 ? 1 : 0, winnerIndex === null ? 1 : 0],
  ];

  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const stmts = [];

  for (const [uid, name, score, win, loss, draw] of entries) {
    const clean = String(name ?? "").trim() !== "" ? String(name).trim() : "Sporcu";
    const lower = clean.toLocaleLowerCase("tr-TR");
    const safeUid = uid !== "" ? uid : "legacy";
    const key = `${safeUid}|${lower}`;

    stmts.push(
      db
        .prepare(
          `INSERT INTO scoreboard (
            player_key, display_name, wins, losses, draws,
            total_pushups, best_round, matches_played, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
          ON CONFLICT(player_key) DO UPDATE SET
            display_name = excluded.display_name,
            wins = scoreboard.wins + excluded.wins,
            losses = scoreboard.losses + excluded.losses,
            draws = scoreboard.draws + excluded.draws,
            total_pushups = scoreboard.total_pushups + excluded.total_pushups,
            best_round = MAX(scoreboard.best_round, excluded.best_round),
            matches_played = scoreboard.matches_played + 1,
            updated_at = excluded.updated_at`
        )
        .bind(key, clean, win, loss, draw, score, score, nowIso)
    );
  }

  await db.batch(stmts);
}

async function finalizeRoom(db, roomRow, reason, forfeiterId, now) {
  if (!roomRow) return null;
  const fresh = await getRoomById(db, roomRow.id);
  if (!fresh || fresh.state === "finished") {
    return fresh;
  }

  const prevState = fresh.state || "lobby";
  const p1 = fresh.p1_id;
  const p2 = fresh.p2_id;
  const s1 = Number(fresh.p1_score || 0);
  const s2 = Number(fresh.p2_score || 0);

  let finalReason = reason;
  let winnerId = null;
  let isDraw = 0;
  let shouldRecord = 0;

  if ((reason === "disconnect" || reason === "cancelled") && prevState !== "playing") {
    finalReason = "cancelled";
  } else {
    if ((reason === "forfeit" || reason === "disconnect") && (forfeiterId === p1 || forfeiterId === p2)) {
      winnerId = forfeiterId === p1 ? p2 : p1;
    } else {
      if (s1 > s2) {
        winnerId = p1;
      } else if (s2 > s1) {
        winnerId = p2;
      } else {
        isDraw = 1;
      }
    }
    if (!fresh.recorded) {
      shouldRecord = 1;
    }
  }

  const upd = await db
    .prepare(
      `UPDATE rooms
       SET state = 'finished',
           reason = ?,
           winner_id = ?,
           is_draw = ?,
           recorded = CASE WHEN ? = 1 THEN 1 ELSE recorded END,
           updated_at = ?
       WHERE id = ? AND state != 'finished'`
    )
    .bind(finalReason, winnerId, isDraw, shouldRecord, now, fresh.id)
    .run();

  if ((upd.meta?.changes ?? 0) > 0) {
    await db
      .prepare("UPDATE online_users SET room_id = NULL WHERE client_id IN (?, ?) AND room_id = ?")
      .bind(p1, p2, fresh.id)
      .run();

    if (shouldRecord === 1) {
      const winnerIdx = winnerId === p1 ? 1 : winnerId === p2 ? 2 : null;
      await recordMatchToScoreboard(
        String(fresh.p1_uid || p1),
        String(fresh.p1_name || "Sporcu"),
        s1,
        String(fresh.p2_uid || p2),
        String(fresh.p2_name || "Sporcu"),
        s2,
        winnerIdx
      );
    }
  }

  return await getRoomById(db, fresh.id);
}

async function pruneState(db, now) {
  await db.batch([
    db.prepare(
      `UPDATE online_users
       SET room_id = NULL
       WHERE room_id IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM rooms r WHERE r.id = online_users.room_id AND r.state != 'finished'
         )`
    ),
    db.prepare("DELETE FROM online_users WHERE room_id IS NULL AND last_seen < ?").bind(now - ONLINE_TTL),
    db.prepare(
      `DELETE FROM match_queue
       WHERE client_id NOT IN (
         SELECT client_id FROM online_users
         WHERE room_id IS NULL AND last_seen >= ?
       )`
    ).bind(now - QUEUE_TTL),
    db.prepare(
      `UPDATE rooms
       SET state = 'playing', updated_at = ?
       WHERE state = 'countdown' AND match_start <= ?`
    ).bind(now, now),
  ]);

  const { results: staleRooms } = await db
    .prepare(
      `SELECT * FROM rooms
       WHERE state != 'finished'
         AND (
           (state = 'playing' AND match_end + 1.0 <= ?)
           OR p1_last_seen < ?
           OR p2_last_seen < ?
         )`
    )
    .bind(now, now - ROOM_IDLE_TTL, now - ROOM_IDLE_TTL)
    .all();

  if (staleRooms && staleRooms.length > 0) {
    for (const r of staleRooms) {
      if (r.state === "playing" && now >= Number(r.match_end || 0) + 1.0) {
        await finalizeRoom(db, r, "time_up", null, now);
      } else if (Number(r.p1_last_seen || 0) < now - ROOM_IDLE_TTL) {
        await finalizeRoom(db, r, "disconnect", r.p1_id, now);
      } else if (Number(r.p2_last_seen || 0) < now - ROOM_IDLE_TTL) {
        await finalizeRoom(db, r, "disconnect", r.p2_id, now);
      }
    }
  }

  await db
    .prepare("DELETE FROM rooms WHERE state = 'finished' AND updated_at < ?")
    .bind(now - 45)
    .run();
}

async function parseRequestInput(request) {
  if (request.method === "GET" || request.method === "HEAD") {
    return {};
  }
  let raw = "";
  try {
    raw = await request.text();
  } catch {
    return {};
  }
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {}

  try {
    const params = new URLSearchParams(raw);
    const obj = {};
    for (const [k, v] of params.entries()) {
      obj[k] = v;
    }
    return obj;
  } catch {
    return {};
  }
}

async function handleApi(request, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  }

  const db = env.DB;
  if (!db) {
    return jsonResponse({ ok: false, error: "missing_d1_binding" }, 500);
  }

  const url = new URL(request.url);
  const input = await parseRequestInput(request);
  const action = String(url.searchParams.get("action") ?? input.action ?? "scoreboard");
  const now = Date.now() / 1000;

  if (action === "scoreboard") {
    return jsonResponse({
      ok: true,
      scoreboard: await readScoreboardRows(db),
      server_now: now,
    });
  }

  const rawClientId = String(input.client_id ?? "").trim();
  const clientId = isValidId(rawClientId, "p_") ? rawClientId : newId("p_");

  const rawUid = String(input.player_uid ?? "").trim();
  let playerUid = isValidId(rawUid, "u_") ? rawUid : "";

  const hasExplicitName = Object.prototype.hasOwnProperty.call(input, "username")
    || Object.prototype.hasOwnProperty.call(input, "name");
  const username = sanitizeName(input.username ?? input.name ?? "Sporcu");

  let roomIdInput = String(input.room_id ?? "").trim();
  if (roomIdInput !== "" && !isValidId(roomIdInput, "r_")) {
    roomIdInput = "";
  }

  const prevOnline = await db
    .prepare("SELECT * FROM online_users WHERE client_id = ?")
    .bind(clientId)
    .first();

  if (playerUid === "") {
    const prevUid = String(prevOnline?.uid ?? "");
    playerUid = isValidId(prevUid, "u_") ? prevUid : newId("u_");
  }

  let existingRoomId = prevOnline?.room_id || null;
  let existingRoom = existingRoomId ? await getRoomById(db, existingRoomId) : null;
  if (!existingRoom || existingRoom.state === "finished") {
    existingRoomId = null;
    existingRoom = null;
  }

  let finalName = username;
  if (
    !hasExplicitName
    || ((username === "Sporcu" || username === "Athlete") && action !== "find_match" && prevOnline?.name)
  ) {
    finalName = String(prevOnline?.name || username);
  }

  await db
    .prepare(
      `INSERT INTO online_users (client_id, name, uid, last_seen, room_id)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(client_id) DO UPDATE SET
         name = excluded.name,
         uid = excluded.uid,
         last_seen = excluded.last_seen,
         room_id = excluded.room_id`
    )
    .bind(clientId, finalName, playerUid, now, existingRoomId)
    .run();

  let activeRoomId = existingRoomId || (roomIdInput !== "" ? roomIdInput : null);
  let activeRoom = activeRoomId ? await getRoomById(db, activeRoomId) : null;
  if (activeRoom && (activeRoom.p1_id === clientId || activeRoom.p2_id === clientId)) {
    if (action !== "leave_room") {
      const seenCol = activeRoom.p1_id === clientId ? "p1_last_seen" : "p2_last_seen";
      await db
        .prepare(`UPDATE rooms SET ${seenCol} = ? WHERE id = ?`)
        .bind(now, activeRoom.id)
        .run();
    }
  } else {
    activeRoomId = null;
    activeRoom = null;
  }

  // Temizlik aktif kullanıcının last_seen bilgisi güncellendikten sonra çalıştırılır
  await pruneState(db, now);

  const refreshedOnline = await db
    .prepare("SELECT room_id FROM online_users WHERE client_id = ?")
    .bind(clientId)
    .first();
  existingRoomId = refreshedOnline?.room_id || null;

  if (activeRoomId) {
    activeRoom = await getRoomById(db, activeRoomId);
    if (!activeRoom) activeRoomId = null;
  }

  switch (action) {
    case "heartbeat": {
      const counts = await getCounts(db);
      return jsonResponse({
        ok: true,
        client_id: clientId,
        player_uid: playerUid,
        online_count: counts.onlineCount,
        waiting_count: counts.waitingCount,
        server_now: now,
      });
    }

    case "find_match": {
      if (existingRoomId) {
        let curRoom = await getRoomById(db, existingRoomId);
        if (curRoom && curRoom.state !== "finished") {
          const age = now - Number(curRoom.updated_at || 0);
          if (input.fresh && age > 3.0) {
            const reason = curRoom.state === "playing" ? "forfeit" : "cancelled";
            await finalizeRoom(db, curRoom, reason, clientId, now);
            existingRoomId = null;
          } else {
            const counts = await getCounts(db);
            return jsonResponse({
              ok: true,
              status: "matched",
              client_id: clientId,
              player_uid: playerUid,
              room: rowToRoom(curRoom),
              online_count: counts.onlineCount,
              waiting_count: counts.waitingCount,
              server_now: now,
            });
          }
        }
      }

      await db.prepare("DELETE FROM match_queue WHERE client_id = ?").bind(clientId).run();

      const { results: candidates } = await db
        .prepare(
          `SELECT q.client_id, o.name, o.uid
           FROM match_queue q
           JOIN online_users o ON o.client_id = q.client_id
           WHERE q.client_id != ?
             AND o.room_id IS NULL
             AND o.last_seen >= ?`
        )
        .bind(clientId, now - QUEUE_TTL)
        .all();

      const pool = [...(candidates || [])];
      while (pool.length > 0) {
        const randIdx = Math.floor(Math.random() * pool.length);
        const partner = pool.splice(randIdx, 1)[0];

        const claim = await db
          .prepare("DELETE FROM match_queue WHERE client_id = ?")
          .bind(partner.client_id)
          .run();

        if ((claim.meta?.changes ?? 0) === 0) {
          continue;
        }

        const partnerOnline = await db
          .prepare("SELECT client_id, name, uid, room_id FROM online_users WHERE client_id = ?")
          .bind(partner.client_id)
          .first();

        if (!partnerOnline || partnerOnline.room_id) {
          continue;
        }

        const rid = newId("r_");
        const partnerId = partnerOnline.client_id;
        const partnerName = String(partnerOnline.name || "Sporcu");
        const partnerUid = String(partnerOnline.uid || partnerId);
        const myName = finalName;

        await db.batch([
          db
            .prepare(
              `INSERT INTO rooms (
                id, p1_id, p2_id, p1_name, p2_name, p1_uid, p2_uid,
                p1_cam, p2_cam, p1_ready, p2_ready, p1_score, p2_score,
                p1_last_rep, p2_last_rep, p1_last_seen, p2_last_seen,
                state, duration, match_start, match_end, winner_id, is_draw, reason, recorded, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'off', 'off', 0, 0, 0, 0, 0, 0, ?, ?, 'lobby', ?, 0, 0, NULL, 0, NULL, 0, ?)`
            )
            .bind(rid, partnerId, clientId, partnerName, myName, partnerUid, playerUid, now, now, GAME_DURATION, now),
          db.prepare("UPDATE online_users SET room_id = ? WHERE client_id = ?").bind(rid, partnerId),
          db.prepare("UPDATE online_users SET room_id = ? WHERE client_id = ?").bind(rid, clientId),
        ]);

        const createdRoom = await getRoomById(db, rid);
        const counts = await getCounts(db);
        return jsonResponse({
          ok: true,
          status: "matched",
          client_id: clientId,
          player_uid: playerUid,
          room: rowToRoom(createdRoom),
          online_count: counts.onlineCount,
          waiting_count: counts.waitingCount,
          server_now: now,
        });
      }

      // Kuyruğa girmeden önce bu milisaniyede başka biri tarafından eşleştirilmiş mi kontrol et
      const recheck = await db
        .prepare("SELECT room_id FROM online_users WHERE client_id = ?")
        .bind(clientId)
        .first();
      if (recheck?.room_id) {
        const matchedRoom = await getRoomById(db, recheck.room_id);
        if (matchedRoom && matchedRoom.state !== "finished") {
          const counts = await getCounts(db);
          return jsonResponse({
            ok: true,
            status: "matched",
            client_id: clientId,
            player_uid: playerUid,
            room: rowToRoom(matchedRoom),
            online_count: counts.onlineCount,
            waiting_count: counts.waitingCount,
            server_now: now,
          });
        }
      }

      await db
        .prepare(
          `INSERT INTO match_queue (client_id, created_at) VALUES (?, ?)
           ON CONFLICT(client_id) DO UPDATE SET created_at = excluded.created_at`
        )
        .bind(clientId, now)
        .run();

      const counts = await getCounts(db);
      return jsonResponse({
        ok: true,
        status: "waiting",
        client_id: clientId,
        player_uid: playerUid,
        online_count: counts.onlineCount,
        waiting_count: counts.waitingCount,
        server_now: now,
      });
    }

    case "cancel_match": {
      await db.prepare("DELETE FROM match_queue WHERE client_id = ?").bind(clientId).run();
      const counts = await getCounts(db);
      return jsonResponse({
        ok: true,
        status: "idle",
        client_id: clientId,
        player_uid: playerUid,
        online_count: counts.onlineCount,
        waiting_count: counts.waitingCount,
        server_now: now,
      });
    }

    case "poll": {
      const counts = await getCounts(db);
      if (activeRoom) {
        return jsonResponse({
          ok: true,
          status: "in_room",
          client_id: clientId,
          player_uid: playerUid,
          room: rowToRoom(activeRoom),
          scoreboard: activeRoom.state === "finished" ? await readScoreboardRows(db) : null,
          online_count: counts.onlineCount,
          waiting_count: counts.waitingCount,
          server_now: now,
        });
      }
      const queued = await db
        .prepare("SELECT client_id FROM match_queue WHERE client_id = ?")
        .bind(clientId)
        .first();
      return jsonResponse({
        ok: true,
        status: queued ? "waiting" : "idle",
        client_id: clientId,
        player_uid: playerUid,
        online_count: counts.onlineCount,
        waiting_count: counts.waitingCount,
        server_now: now,
      });
    }

    case "camera_status": {
      const counts = await getCounts(db);
      if (activeRoom) {
        if (activeRoom.state === "lobby") {
          const cam = String(input.status ?? "off");
          if (cam === "on" || cam === "off" || cam === "denied") {
            const camCol = activeRoom.p1_id === clientId ? "p1_cam" : "p2_cam";
            await db
              .prepare(`UPDATE rooms SET ${camCol} = ?, updated_at = ? WHERE id = ? AND state = 'lobby'`)
              .bind(cam, now, activeRoom.id)
              .run();
            activeRoom = await getRoomById(db, activeRoom.id);
          }
        }
        return jsonResponse({
          ok: true,
          client_id: clientId,
          player_uid: playerUid,
          room: rowToRoom(activeRoom),
          online_count: counts.onlineCount,
          waiting_count: counts.waitingCount,
          server_now: now,
        });
      }
      return jsonResponse({
        ok: false,
        online_count: counts.onlineCount,
        waiting_count: counts.waitingCount,
        server_now: now,
      });
    }

    case "ready": {
      const counts = await getCounts(db);
      if (activeRoom) {
        if (activeRoom.state === "lobby") {
          const readyVal = input.ready ? 1 : 0;
          const readyCol = activeRoom.p1_id === clientId ? "p1_ready" : "p2_ready";
          await db
            .prepare(`UPDATE rooms SET ${readyCol} = ?, updated_at = ? WHERE id = ? AND state = 'lobby'`)
            .bind(readyVal, now, activeRoom.id)
            .run();

          const matchStart = now + COUNTDOWN_SECONDS;
          const matchEnd = matchStart + GAME_DURATION;
          await db
            .prepare(
              `UPDATE rooms
               SET state = 'countdown', match_start = ?, match_end = ?, updated_at = ?
               WHERE id = ? AND state = 'lobby' AND p1_ready = 1 AND p2_ready = 1`
            )
            .bind(matchStart, matchEnd, now, activeRoom.id)
            .run();

          activeRoom = await getRoomById(db, activeRoom.id);
        }
        return jsonResponse({
          ok: true,
          client_id: clientId,
          player_uid: playerUid,
          room: rowToRoom(activeRoom),
          online_count: counts.onlineCount,
          waiting_count: counts.waitingCount,
          server_now: now,
        });
      }
      return jsonResponse({
        ok: false,
        online_count: counts.onlineCount,
        waiting_count: counts.waitingCount,
        server_now: now,
      });
    }

    case "rep": {
      const counts = await getCounts(db);
      if (activeRoom) {
        const matchStart = Number(activeRoom.match_start || 0);
        const matchEnd = Number(activeRoom.match_end || 0);
        const inPlayWindow = activeRoom.state === "playing"
          || (activeRoom.state === "countdown" && matchStart > 0 && now >= matchStart - 0.3);

        if (inPlayWindow && now <= matchEnd + 0.8) {
          if (activeRoom.state === "countdown" && now >= matchStart) {
            await db
              .prepare("UPDATE rooms SET state = 'playing' WHERE id = ? AND state = 'countdown'")
              .bind(activeRoom.id)
              .run();
          }

          const isP1 = activeRoom.p1_id === clientId;
          const scoreCol = isP1 ? "p1_score" : "p2_score";
          const repCol = isP1 ? "p1_last_rep" : "p2_last_rep";
          const curScore = Number(isP1 ? activeRoom.p1_score : activeRoom.p2_score) || 0;
          const lastRep = Number(isP1 ? activeRoom.p1_last_rep : activeRoom.p2_last_rep) || 0;
          const seq = input.seq !== undefined && input.seq !== null ? parseInt(input.seq, 10) : curScore + 1;

          if (Number.isFinite(seq) && seq > curScore) {
            const anchor = lastRep > 0 ? lastRep : matchStart - 0.3;
            const elapsed = Math.max(0, now - anchor);
            let maxPossible = Math.floor(elapsed / MIN_REP_INTERVAL);
            if (lastRep <= 0 && elapsed >= 0) {
              maxPossible = Math.max(1, maxPossible);
            }
            const add = Math.min(seq - curScore, maxPossible, 3);
            if (add > 0) {
              await db
                .prepare(
                  `UPDATE rooms
                   SET ${scoreCol} = ${scoreCol} + ?,
                       ${repCol} = ?,
                       updated_at = ?
                   WHERE id = ? AND ${scoreCol} = ? AND state != 'finished'`
                )
                .bind(add, now, now, activeRoom.id, curScore)
                .run();
            }
          }
          activeRoom = await getRoomById(db, activeRoom.id);
        }

        return jsonResponse({
          ok: true,
          client_id: clientId,
          player_uid: playerUid,
          room: rowToRoom(activeRoom),
          online_count: counts.onlineCount,
          waiting_count: counts.waitingCount,
          server_now: now,
        });
      }
      return jsonResponse({
        ok: false,
        online_count: counts.onlineCount,
        waiting_count: counts.waitingCount,
        server_now: now,
      });
    }

    case "finish": {
      const counts = await getCounts(db);
      if (activeRoom) {
        if (activeRoom.state !== "finished" && now >= Number(activeRoom.match_end || 0)) {
          activeRoom = await finalizeRoom(db, activeRoom, "time_up", null, now);
        }
        return jsonResponse({
          ok: true,
          client_id: clientId,
          player_uid: playerUid,
          room: rowToRoom(activeRoom),
          scoreboard: activeRoom?.state === "finished" ? await readScoreboardRows(db) : null,
          online_count: counts.onlineCount,
          waiting_count: counts.waitingCount,
          server_now: now,
        });
      }
      return jsonResponse({
        ok: false,
        scoreboard: await readScoreboardRows(db),
        online_count: counts.onlineCount,
        waiting_count: counts.waitingCount,
        server_now: now,
      });
    }

    case "leave_room": {
      await db.prepare("DELETE FROM match_queue WHERE client_id = ?").bind(clientId).run();
      if (activeRoom) {
        if (activeRoom.state !== "finished") {
          const reason = activeRoom.state === "playing" ? "forfeit" : "cancelled";
          activeRoom = await finalizeRoom(db, activeRoom, reason, clientId, now);
        }
        await db.prepare("UPDATE online_users SET room_id = NULL WHERE client_id = ?").bind(clientId).run();
        const counts = await getCounts(db);
        return jsonResponse({
          ok: true,
          client_id: clientId,
          player_uid: playerUid,
          room: rowToRoom(activeRoom),
          scoreboard: await readScoreboardRows(db),
          online_count: counts.onlineCount,
          waiting_count: counts.waitingCount,
          server_now: now,
        });
      }

      await db.prepare("UPDATE online_users SET room_id = NULL WHERE client_id = ?").bind(clientId).run();
      const counts = await getCounts(db);
      return jsonResponse({
        ok: true,
        client_id: clientId,
        player_uid: playerUid,
        scoreboard: await readScoreboardRows(db),
        online_count: counts.onlineCount,
        waiting_count: counts.waitingCount,
        server_now: now,
      });
    }
  }

  const counts = await getCounts(db);
  return jsonResponse({
    ok: false,
    error: "unknown_action",
    online_count: counts.onlineCount,
    waiting_count: counts.waitingCount,
    server_now: now,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api.php" || url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env);
      } catch (err) {
        return jsonResponse(
          {
            ok: false,
            error: "server_error",
            detail: String(err?.message || err),
          },
          500
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};
