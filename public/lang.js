(function () {
  const TRANSLATIONS = {
    tr: {
      page_title: "Şınav Düellosu 1v1",
      online: "Aktif",
      waiting: "Bekliyor",
      status_preparing: "Hazırlanıyor...",
      status_connected: "Bağlı",
      status_error: "Sunucu hatası",
      hero_title: "💪 ŞINAV DÜELLOSU",
      hero_sub: "Rastgele gerçek rakiple eşleş, kamerayı aç, 60 saniyede en çok şınavı sen çek!",
      player_name_label: "Oyuncu Adın",
      username_placeholder: "Örn: DemirKral",
      default_player: "Sporcu",
      btn_find_match: "⚡ EŞLEŞTİR",
      home_hint: "Eşleşme bulununca kamera izni istenecek. Telefonu yere/duvara yaslayıp hazırlanabilirsin.",
      board_title: "🏆 Skor Tablosu",
      board_recent_title: "🏆 Güncel Skor Tablosu",
      btn_refresh: "Yenile",
      th_athlete: "Sporcu",
      th_wins: "G",
      th_draws: "B",
      th_losses: "M",
      th_total: "Toplam",
      th_best: "Rekor",
      loading: "Yükleniyor...",
      board_empty: "Henüz maç yapılmadı. İlk şampiyon sen ol!",
      board_error: "Skor tablosu alınamadı (API kontrol et)",
      finding_title: "Rakip Aranıyor...",
      finding_sub: "Aktif oyuncular arasından rastgele biriyle eşleştiriliyorsun.",
      waiting_requeue: "Bağlantı yenileniyor, rakip aranıyor...",
      btn_cancel: "İptal Et",
      you_upper: "SEN",
      opp_upper: "RAKİP",
      you_label: "Sen",
      opp_label: "Rakip",
      cam_waiting: "Kamera bekleniyor",
      cam_opening_title: "Kamera Açılıyor...",
      cam_opening_sub: "Lütfen kamera iznine onay ver.",
      ai_loading_title: "Yapay Zeka Yükleniyor...",
      ai_loading_sub: "Şınav sayacı hazırlanıyor (birkaç saniye sürer).",
      pose_model_loading: "Model yükleniyor...",
      cam_on: "Kamera açık",
      cam_err_badge: "Kamera/Model hatası",
      cam_err_title: "Kamera veya Model Açılamadı",
      cam_https_error: "Kamera açmak için güvenli bağlantı (HTTPS) gerekiyor.",
      cam_detail: "Detay",
      cam_retry: "Tekrar dene",
      timer_ready_up: "HAZIRLIK",
      timer_starting: "BAŞLIYOR",
      timer_time_left: "KALAN SÜRE",
      countdown_sub: "Telefonu bırak ve şınav pozisyonu al!",
      opp_preparing: "Hazırlanıyor",
      opp_connected: "Bağlandı",
      opp_ready: "✅ HAZIR!",
      opp_cam_on: "Kamerası açık",
      opp_cam_denied: "Kamera izni yok",
      opp_live: "Rakip Canlı",
      state_pushing: "🔥 ÇEKİYOR",
      pose_open_cam: "Kamerayı aç",
      pose_no_body: "Vücut görünmüyor - geri çekil",
      pose_arms_visible: "Kolların net görünsün",
      pose_great_ready: "Pozisyon harika! Hazır basabilirsin",
      pose_get_pos: "Şınav pozisyonu al",
      pose_hands_floor: "Eller yerde olmalı!",
      pose_go_down: "Aşağı in ⬇️",
      pose_push_up: "Yukarı bas ⬆️",
      angle_label: "Açı",
      overlay_cam_title: "Kamera İzni Gerekli",
      overlay_cam_sub: "Şınavlarını sayabilmemiz için kameraya izin ver.",
      btn_enable_cam: "📷 Kamerayı Aç",
      btn_flip_cam: "🔄 Ön / Arka",
      btn_ready: "✅ HAZIRIM",
      btn_ready_cancel: "⏳ HAZIRSIN (İptal)",
      you_ready_badge: "✅ HAZIR",
      btn_leave: "🚪 Çık",
      btn_forfeit: "🏳️ Pes Et",
      result_won: "KAZANDIN!",
      result_draw: "BERABERE!",
      result_lost: "KAYBETTİN",
      reason_opp_left: "Rakip maçtan ayrıldı / pes etti.",
      reason_you_left: "Maçtan ayrıldın.",
      reason_time_up: "Süre doldu!",
      btn_back_home: "🏠 Ana Menüye Dön",
      match_cancelled_alert: "Maç başlamadan iptal edildi (rakip ayrıldı).",
      server_connect_error: "Sunucuya bağlanılamadı. Lütfen tekrar dene."
    },
    en: {
      page_title: "Push-Up Duel 1v1",
      online: "Online",
      waiting: "Waiting",
      status_preparing: "Connecting...",
      status_connected: "Connected",
      status_error: "Server error",
      hero_title: "💪 PUSH-UP DUEL",
      hero_sub: "Match with a real opponent, open your camera, and do the most push-ups in 60s!",
      player_name_label: "Player Name",
      username_placeholder: "e.g. IronKing",
      default_player: "Athlete",
      btn_find_match: "⚡ FIND MATCH",
      home_hint: "Camera permission will be asked on match. Lean your phone on the floor or wall.",
      board_title: "🏆 Leaderboard",
      board_recent_title: "🏆 Leaderboard",
      btn_refresh: "Refresh",
      th_athlete: "Athlete",
      th_wins: "W",
      th_draws: "D",
      th_losses: "L",
      th_total: "Total",
      th_best: "Best",
      loading: "Loading...",
      board_empty: "No matches yet. Be the first champion!",
      board_error: "Could not load leaderboard (check API)",
      finding_title: "Finding Opponent...",
      finding_sub: "Matching you with a random online player.",
      waiting_requeue: "Refreshing connection, searching...",
      btn_cancel: "Cancel",
      you_upper: "YOU",
      opp_upper: "OPP",
      you_label: "You",
      opp_label: "Opponent",
      cam_waiting: "Waiting for camera",
      cam_opening_title: "Opening Camera...",
      cam_opening_sub: "Please allow camera permission.",
      ai_loading_title: "Loading AI...",
      ai_loading_sub: "Preparing push-up counter (takes a few seconds).",
      pose_model_loading: "Loading AI...",
      cam_on: "Camera on",
      cam_err_badge: "Camera/AI error",
      cam_err_title: "Camera or AI Failed",
      cam_https_error: "Camera access requires a secure HTTPS connection.",
      cam_detail: "Detail",
      cam_retry: "Try again",
      timer_ready_up: "READY UP",
      timer_starting: "STARTING",
      timer_time_left: "TIME LEFT",
      countdown_sub: "Put phone down & get into position!",
      opp_preparing: "Preparing",
      opp_connected: "Connected",
      opp_ready: "✅ READY!",
      opp_cam_on: "Camera on",
      opp_cam_denied: "No camera access",
      opp_live: "Opponent Live",
      state_pushing: "🔥 PUSHING",
      pose_open_cam: "Open camera",
      pose_no_body: "Body not visible - step back",
      pose_arms_visible: "Keep arms visible",
      pose_great_ready: "Great form! Tap Ready",
      pose_get_pos: "Get into push-up position",
      pose_hands_floor: "Hands must be on floor!",
      pose_go_down: "Go down ⬇️",
      pose_push_up: "Push up ⬆️",
      angle_label: "Angle",
      overlay_cam_title: "Camera Permission Needed",
      overlay_cam_sub: "Allow camera access so AI can count your push-ups.",
      btn_enable_cam: "📷 Enable Camera",
      btn_flip_cam: "🔄 Flip Cam",
      btn_ready: "✅ I'M READY",
      btn_ready_cancel: "⏳ READY (Cancel)",
      you_ready_badge: "✅ READY",
      btn_leave: "🚪 Leave",
      btn_forfeit: "🏳️ Forfeit",
      result_won: "YOU WON!",
      result_draw: "DRAW!",
      result_lost: "YOU LOST",
      reason_opp_left: "Opponent left or forfeited.",
      reason_you_left: "You left the match.",
      reason_time_up: "Time's up!",
      btn_back_home: "🏠 Back to Home",
      match_cancelled_alert: "Match cancelled before start (opponent left).",
      server_connect_error: "Could not reach server. Please try again."
    }
  };

  let currentLang = localStorage.getItem("pushup_lang");
  if (currentLang !== "tr" && currentLang !== "en") {
    currentLang = (navigator.language || "").toLowerCase().startsWith("tr") ? "tr" : "en";
  }

  function t(key) {
    return (TRANSLATIONS[currentLang] && TRANSLATIONS[currentLang][key])
      || TRANSLATIONS.tr[key]
      || key;
  }

  function setText(elOrId, key) {
    const el = typeof elOrId === "string" ? document.getElementById(elOrId) : elOrId;
    if (!el) return;
    el.dataset.i18n = key;
    el.textContent = t(key);
  }

  function apply(root = document) {
    document.documentElement.lang = currentLang;
    const titleEl = document.querySelector("title[data-i18n]");
    if (titleEl) {
      document.title = t(titleEl.dataset.i18n);
    }

    root.querySelectorAll("[data-i18n]").forEach((el) => {
      if (el.tagName === "TITLE") return;
      const key = el.dataset.i18n;
      if (key) el.textContent = t(key);
    });

    root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const key = el.dataset.i18nPlaceholder;
      if (key) el.setAttribute("placeholder", t(key));
    });

    const btn = document.getElementById("btnLang");
    if (btn) {
      btn.textContent = currentLang === "tr" ? "🌐 EN" : "🌐 TR";
    }
  }

  function setLang(next) {
    if (next !== "tr" && next !== "en") return;
    currentLang = next;
    localStorage.setItem("pushup_lang", currentLang);
    apply();
  }

  function toggle() {
    setLang(currentLang === "tr" ? "en" : "tr");
  }

  function init() {
    const btn = document.getElementById("btnLang");
    if (btn) {
      btn.addEventListener("click", toggle);
    }
    apply();
  }

  window.I18N = {
    t,
    setText,
    apply,
    setLang,
    toggle,
    getLang: () => currentLang,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
