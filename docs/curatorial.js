/* ==========================================================================
   Pixory Official Website — Curatorial Interactive Engine
   Zero external dependencies · Responsive Pointer/Touch · Power-safe
   ========================================================================== */
(function () {
  'use strict';

  var DEFAULT_VERSION = '2.9.7';

  /* ------------------------------------------------------------------------
     1. Curated Artwork & Editorial Data (100% local docs/assets/images)
     ------------------------------------------------------------------------ */
  var HERO_PLATES = [
    {
      index: '01 / 04',
      folio: '卷一 · 朝夕伴聊',
      stamp: '林汐的手札 · 第 128 天',
      title: '会记事的陪伴，也会写下悄悄话',
      desc: '你随口提过的喜好与约定，TA 都会记在心里；合上手机后，还会把白天的点滴写成一页第一人称睡前手账。',
      src: 'assets/images/gallery-plate-01.webp',
      ratio: '3:4',
      date: '2026.12.15',
      palette: ['#D7C3AA', '#8F7B66', '#465A6E', '#B58963', '#EAE3D6'],
      backQuote: '“今天散步听见风铃响，忽然想起你上周说喜欢雨后的味道。这句话我悄悄记在心底了。”',
      backMetaA: '伴聊手账 · 温柔平静',
      backMetaB: '长期记忆 · 已自动归档'
    },
    {
      index: '02 / 04',
      folio: '卷二 · 平行分岔',
      stamp: '故事路线树 · 3 条分支',
      title: '临时起意的一句话，就能长出新故事',
      desc: '想知道换一种回答会走向哪里？在任意一句对话旁轻轻拨动，即可开启平行剧情线，所有旧回忆完好如初。',
      src: 'assets/images/gallery-plate-02.webp',
      ratio: '3:4',
      date: '2026.12.14',
      palette: ['#C89A69', '#7E5739', '#3E4B5A', '#E1C8A8', '#25262B'],
      backQuote: '“雨停后的车站月台，递出那封信还是藏回风衣口袋——两条命运脉络在本地并排生长，随时回溯。”',
      backMetaA: '树状路线 · 零覆盖保存',
      backMetaB: '上下文快照 · 独立延续'
    },
    {
      index: '03 / 04',
      folio: '卷三 · 展厅与画册',
      stamp: '策展模式 · 无损原图',
      title: '把原画、短片与设定收进同一册画卷',
      desc: '按作品主题建立专属画册与策展展厅：木漏日光影、35mm 光学接触表、矢量纸艺明信片与色彩星盘，一眼看见偏爱。',
      src: 'assets/images/gallery-plate-03.webp',
      ratio: '4:3',
      date: '2026.12.13',
      palette: ['#8C7CA0', '#D9C8B6', '#564969', '#B9987B', '#EAE6DE'],
      backQuote: '“提起旧钟楼的那场雪时，角色自然翻阅了设定集第三章。你的收藏不再沉睡在杂乱相册里。”',
      backMetaA: '零裁切排版 · 10 色艺术纸',
      backMetaB: 'OKLab 视觉索引 · 离线运行'
    },
    {
      index: '04 / 04',
      folio: '卷四 · 掌心私藏',
      stamp: '100% 本地 · 双空间隔离',
      title: '不经过任何云端，只属于你一个人的角落',
      desc: '无需注册账号，没有后台同步或审查。普通与私密双空间物理隔离，原图无损留存，一键全量备份带走。',
      src: 'assets/images/gallery-plate-04.webp',
      ratio: '3:4',
      date: '2026.12.12',
      palette: ['#5D7A6C', '#98AE9F', '#32483E', '#D5DCD4', '#1F2622'],
      backQuote: '“不联网注册，不上传任何服务器。你的偏爱、故事与软肋，只有你自己能打开。”',
      backMetaA: '独立 SQLite · 独立密钥锁',
      backMetaB: '全量无损包 · 开源可审计'
    }
  ];

  var PAPER_PRESETS = {
    cotton: {
      name: '暖棉纸',
      bg: '#F7F4EC',
      ink: '#1E1D1A',
      line: 'rgba(28, 27, 24, 0.13)',
      mat: 'rgba(28, 27, 24, 0.04)',
      accent: '#866745'
    },
    coldwhite: {
      name: '冷白卡',
      bg: '#F7F9FB',
      ink: '#1A1D22',
      line: 'rgba(26, 29, 34, 0.12)',
      mat: 'rgba(26, 29, 34, 0.035)',
      accent: '#4F667E'
    },
    terracotta: {
      name: '陶粉纸',
      bg: '#EFE2DD',
      ink: '#291E1C',
      line: 'rgba(41, 30, 28, 0.14)',
      mat: 'rgba(41, 30, 28, 0.045)',
      accent: '#8E5748'
    },
    darkroom: {
      name: '暗房黑',
      bg: '#16161A',
      ink: '#EFECE4',
      line: 'rgba(239, 236, 228, 0.15)',
      mat: 'rgba(255, 255, 255, 0.04)',
      accent: '#C5A375'
    }
  };

  var GALLERY_SCENES = [
    {
      id: 'lake',
      code: '01A',
      title: '暮湖残照',
      ratio: '16:9',
      src: 'assets/images/lake-sunset.jpg',
      weights: [0.68, 0.20, 0.12],
      zone: 'warm',
      hueDeg: 32,
      radius: 0.76,
      hex: '#C98A4E'
    },
    {
      id: 'dawn',
      code: '02A',
      title: '雪岭初霁',
      ratio: '16:9',
      src: 'assets/images/mountain-dawn.jpg',
      weights: [0.16, 0.66, 0.18],
      zone: 'cool',
      hueDeg: 212,
      radius: 0.72,
      hex: '#577A9D'
    },
    {
      id: 'garden',
      code: '03A',
      title: '午后庭院',
      ratio: '16:9',
      src: 'assets/images/gallery-garden.jpg',
      weights: [0.22, 0.14, 0.64],
      zone: 'cool',
      hueDeg: 146,
      radius: 0.68,
      hex: '#5E8470'
    },
    {
      id: 'scene3',
      code: '04A',
      title: '灯影回廊',
      ratio: '16:9',
      src: 'assets/images/gallery-scene-03.jpg',
      weights: [0.54, 0.34, 0.12],
      zone: 'warm',
      hueDeg: 44,
      radius: 0.62,
      hex: '#B88958'
    },
    {
      id: 'scene4',
      code: '05A',
      title: '青岚微雨',
      ratio: '16:9',
      src: 'assets/images/gallery-scene-04.jpg',
      weights: [0.18, 0.44, 0.38],
      zone: 'cool',
      hueDeg: 194,
      radius: 0.56,
      hex: '#5A7B86'
    },
    {
      id: 'plate1',
      code: '06A',
      title: '风铃手札',
      ratio: '3:4',
      src: 'assets/images/gallery-plate-01.webp',
      weights: [0.46, 0.30, 0.24],
      zone: 'neutral',
      hueDeg: 78,
      radius: 0.28,
      hex: '#B3A48F'
    },
    {
      id: 'plate2',
      code: '07A',
      title: '雨夜月台',
      ratio: '3:4',
      src: 'assets/images/gallery-plate-02.webp',
      weights: [0.52, 0.36, 0.12],
      zone: 'warm',
      hueDeg: 18,
      radius: 0.48,
      hex: '#B67758'
    },
    {
      id: 'plate4',
      code: '08A',
      title: '静谧画室',
      ratio: '3:4',
      src: 'assets/images/gallery-plate-04.webp',
      weights: [0.24, 0.28, 0.48],
      zone: 'neutral',
      hueDeg: 162,
      radius: 0.24,
      hex: '#7C8A82'
    }
  ];

  var STORY_BRANCHES = {
    a: {
      reply: '她接过那封边缘微皱的信纸，指尖在折痕上停顿了半秒，忽然轻声笑起来：“原来你也一直在等雨停的这一刻。”',
      diary: '23:42 睡前手账 · 今晚把信夹进了设定集扉页。记住TA递信时那点藏不住的紧张，下次下雨还要再提起。'
    },
    b: {
      reply: '列车进站的风掀起衣角，你把信重新收进风衣口袋。她隔着车窗朝你轻轻挥手，灯光把两个人的影子拉得很长。',
      diary: '23:55 睡前手账 · 总觉得TA今天还有半句话没说出口。没关系，属于我们的故事本来就不急着翻到终章。'
    }
  };

  /* ------------------------------------------------------------------------
     2. Theme Toggle (Warm Cotton Paper <-> Darkroom Obsidian) & Header Chrome
     ------------------------------------------------------------------------ */
  function initThemeAndHeader() {
    var root = document.documentElement;
    var btn = document.getElementById('theme-toggle');
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    var iconMoon = document.getElementById('icon-theme-moon');
    var iconSun = document.getElementById('icon-theme-sun');

    function applyTheme(mode, persist) {
      var next = mode === 'darkroom' ? 'darkroom' : 'paper';
      root.setAttribute('data-theme', next);
      if (metaTheme) {
        metaTheme.setAttribute('content', next === 'darkroom' ? '#0B0B0D' : '#F4F1EA');
      }
      if (iconMoon && iconSun) {
        iconMoon.style.display = next === 'darkroom' ? 'none' : 'block';
        iconSun.style.display = next === 'darkroom' ? 'block' : 'none';
      }
      if (btn) {
        btn.setAttribute('aria-label', next === 'darkroom' ? '切换至典藏纸白模式' : '切换至深夜暗房模式');
        btn.setAttribute('title', next === 'darkroom' ? '切回典藏纸白' : '切入深夜暗房');
      }
      if (persist) {
        try {
          localStorage.setItem('pixory_site_theme', next);
        } catch (e) {}
      }
    }

    var saved = 'paper';
    try {
      saved = localStorage.getItem('pixory_site_theme') || 'paper';
    } catch (e) {}
    applyTheme(saved, false);

    if (btn) {
      btn.addEventListener('click', function () {
        var current = root.getAttribute('data-theme');
        applyTheme(current === 'darkroom' ? 'paper' : 'darkroom', true);
      });
    }

    var header = document.getElementById('site-header');
    if (header) {
      var onScroll = function () {
        header.classList.toggle('is-scrolled', window.scrollY > 12);
      };
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
    }
  }

  /* ------------------------------------------------------------------------
     3. Hero Framed Monograph Plate (Switch plates, paper tones, 3D flip)
     ------------------------------------------------------------------------ */
  function initHeroPlate() {
    var card = document.getElementById('hero-plate-card');
    if (!card) return;

    var imgEl = document.getElementById('plate-img');
    var folioEl = document.getElementById('plate-folio');
    var idxEl = document.getElementById('plate-index');
    var titleEl = document.getElementById('plate-title');
    var subEl = document.getElementById('plate-sub');
    var swatchesEl = document.getElementById('plate-swatches');
    var backTitleEl = document.getElementById('plate-back-folio');
    var backQuoteEl = document.getElementById('plate-back-quote');
    var backMetaAEl = document.getElementById('plate-back-meta-a');
    var backMetaBEl = document.getElementById('plate-back-meta-b');
    var backDateEl = document.getElementById('plate-back-date');
    var flipBtn = document.getElementById('plate-flip-btn');
    var folioBtns = document.querySelectorAll('.folio-step');
    var paperBtns = document.querySelectorAll('#hero-paper-dots .paper-dot');

    var activePlateIdx = 0;

    function renderPlate(idx) {
      activePlateIdx = (idx + HERO_PLATES.length) % HERO_PLATES.length;
      var p = HERO_PLATES[activePlateIdx];
      if (imgEl) {
        imgEl.src = p.src;
        imgEl.alt = p.title;
      }
      if (folioEl) folioEl.textContent = p.folio;
      if (idxEl) idxEl.textContent = p.index;
      if (titleEl) titleEl.textContent = p.title;
      if (subEl) subEl.textContent = p.stamp;
      if (backTitleEl) backTitleEl.textContent = p.folio + ' · ARCHIVE NOTE';
      if (backQuoteEl) backQuoteEl.textContent = p.backQuote;
      if (backMetaAEl) backMetaAEl.textContent = p.backMetaA;
      if (backMetaBEl) backMetaBEl.textContent = p.backMetaB;
      if (backDateEl) backDateEl.textContent = p.date + ' · ' + p.ratio;

      if (swatchesEl) {
        swatchesEl.innerHTML = p.palette
          .map(function (hex) {
            return '<span class="plate-swatch-dot" style="background:' + hex + '"></span>';
          })
          .join('');
      }

      folioBtns.forEach(function (b, i) {
        b.classList.toggle('is-active', i === activePlateIdx);
      });
    }

    function applyPaper(key) {
      var preset = PAPER_PRESETS[key] || PAPER_PRESETS.cotton;
      card.style.setProperty('--plate-bg', preset.bg);
      card.style.setProperty('--plate-ink', preset.ink);
      card.style.setProperty('--plate-line', preset.line);
      card.style.setProperty('--plate-mat', preset.mat);
      card.style.setProperty('--plate-accent', preset.accent);

      paperBtns.forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-paper') === key);
      });
    }

    function toggleFlip() {
      card.classList.toggle('is-flipped');
      if (flipBtn) {
        var flipped = card.classList.contains('is-flipped');
        flipBtn.textContent = flipped ? '翻回正面 ↺' : '背面手记 ↻';
      }
    }

    card.addEventListener('click', toggleFlip);
    if (flipBtn) flipBtn.addEventListener('click', toggleFlip);

    folioBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        var idx = parseInt(b.getAttribute('data-plate') || '0', 10);
        if (card.classList.contains('is-flipped')) {
          toggleFlip();
        }
        renderPlate(idx);
      });
    });

    paperBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        applyPaper(b.getAttribute('data-paper') || 'cotton');
      });
    });

    renderPlate(0);
    applyPaper('cotton');
  }

  /* ------------------------------------------------------------------------
     4. Wing I — Curatorial Exhibition Hall (4 Interactive Spaces)
     ------------------------------------------------------------------------ */
  function initExhibitionHall() {
    var tabs = document.querySelectorAll('.ex-tab');
    var panels = document.querySelectorAll('.ex-panel');
    if (!tabs.length) return;

    function activateTab(id) {
      tabs.forEach(function (t) {
        var match = t.getAttribute('data-ex') === id;
        t.classList.toggle('is-active', match);
        t.setAttribute('aria-selected', match ? 'true' : 'false');
      });
      panels.forEach(function (p) {
        p.classList.toggle('is-active', p.getAttribute('data-ex-panel') === id);
      });
      if (id === 'tabletop') {
        layoutTabletop(false);
      }
    }

    tabs.forEach(function (t) {
      t.addEventListener('click', function () {
        activateTab(t.getAttribute('data-ex'));
      });
    });

    /* --- 4.1 Komorebi Frame & Minimal Desk Clock --- */
    var komorebiCanvas = document.getElementById('komorebi-canvas');
    var komorebiPhoto = document.getElementById('komorebi-photo');
    var komorebiMoodBtns = document.querySelectorAll('[data-komorebi-mood]');
    var komorebiNextBtn = document.getElementById('komorebi-next-art');
    var clockTimeEl = document.getElementById('desk-clock-time');
    var clockDateEl = document.getElementById('desk-clock-date');
    var komorebiArtIndex = 0;
    var komorebiArts = GALLERY_SCENES.slice(0, 4);

    function updateDeskClock() {
      if (!clockTimeEl) return;
      var now = new Date();
      var hh = String(now.getHours()).padStart(2, '0');
      var mm = String(now.getMinutes()).padStart(2, '0');
      var ss = String(now.getSeconds()).padStart(2, '0');
      clockTimeEl.textContent = hh + ':' + mm + ':' + ss;
      if (clockDateEl) {
        var days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
        clockDateEl.textContent =
          now.getFullYear() + '.' +
          String(now.getMonth() + 1).padStart(2, '0') + '.' +
          String(now.getDate()).padStart(2, '0') + ' · ' + days[now.getDay()];
      }
    }

    updateDeskClock();
    var clockTimer = null;
    function syncClockTimer(isVisible) {
      var isClock = komorebiCanvas && komorebiCanvas.getAttribute('data-mood') === 'clock';
      if (isVisible && isClock) {
        if (!clockTimer) {
          updateDeskClock();
          clockTimer = setInterval(updateDeskClock, 1000);
        }
      } else if (clockTimer) {
        clearInterval(clockTimer);
        clockTimer = null;
      }
    }

    var exhibitionVisible = true;
    var exSection = document.getElementById('exhibition');
    if (exSection && 'IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        exhibitionVisible = Boolean(entries[0] && entries[0].isIntersecting);
        syncClockTimer(exhibitionVisible);
      }, { threshold: 0.1 });
      io.observe(exSection);
    }

    komorebiMoodBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        var mood = b.getAttribute('data-komorebi-mood');
        if (komorebiCanvas) komorebiCanvas.setAttribute('data-mood', mood);
        komorebiMoodBtns.forEach(function (x) {
          x.classList.toggle('is-active', x === b);
        });
        syncClockTimer(exhibitionVisible);
      });
    });

    if (komorebiNextBtn && komorebiPhoto) {
      komorebiNextBtn.addEventListener('click', function () {
        komorebiArtIndex = (komorebiArtIndex + 1) % komorebiArts.length;
        komorebiPhoto.src = komorebiArts[komorebiArtIndex].src;
        komorebiPhoto.alt = komorebiArts[komorebiArtIndex].title;
      });
    }

    /* --- 4.2 35mm Optical Contact Sheet & Gliding Loupe --- */
    var contactStage = document.getElementById('contact-sheet-stage');
    var contactGrid = document.getElementById('contact-grid');
    var loupeEl = document.getElementById('optical-loupe');
    var loupeInner = document.getElementById('optical-loupe-inner');
    var loupeTag = document.getElementById('optical-loupe-tag');
    var contactHud = document.getElementById('contact-hud');

    if (contactGrid) {
      contactGrid.innerHTML = GALLERY_SCENES.map(function (item, idx) {
        return (
          '<div class="contact-cell" data-scene-idx="' + idx + '">' +
            '<div class="contact-frame-box">' +
              '<img src="' + item.src + '" alt="' + item.title + '" loading="lazy" />' +
            '</div>' +
            '<div class="contact-frame-meta">' +
              '<span>' + item.code + '</span>' +
              '<span>' + item.title + '</span>' +
            '</div>' +
          '</div>'
        );
      }).join('');
    }

    if (contactStage && loupeEl && loupeInner) {
      var activeCell = null;
      var ZOOM = 2.25;

      function updateLoupe(clientX, clientY) {
        var stageRect = contactStage.getBoundingClientRect();
        var el = document.elementFromPoint(clientX, clientY);
        var cell = el ? el.closest('.contact-cell') : null;
        if (!cell) {
          loupeEl.classList.remove('is-visible');
          if (activeCell) {
            activeCell.classList.remove('is-louped');
            activeCell = null;
          }
          return;
        }

        if (activeCell !== cell) {
          if (activeCell) activeCell.classList.remove('is-louped');
          activeCell = cell;
          activeCell.classList.add('is-louped');
        }

        var idx = parseInt(cell.getAttribute('data-scene-idx') || '0', 10);
        var item = GALLERY_SCENES[idx];
        var box = cell.querySelector('.contact-frame-box');
        if (!box || !item) return;

        var boxRect = box.getBoundingClientRect();
        var u = Math.max(0, Math.min(1, (clientX - boxRect.left) / Math.max(1, boxRect.width)));
        var v = Math.max(0, Math.min(1, (clientY - boxRect.top) / Math.max(1, boxRect.height)));

        var loupeW = loupeEl.offsetWidth || 152;
        var loupeH = loupeEl.offsetHeight || 152;
        var lx = clientX - stageRect.left - loupeW * 0.5;
        var ly = clientY - stageRect.top - loupeH - 18;
        if (ly < 10) ly = clientY - stageRect.top + 22;
        lx = Math.max(10, Math.min(stageRect.width - loupeW - 10, lx));
        ly = Math.max(10, Math.min(stageRect.height - loupeH - 10, ly));

        loupeEl.style.transform = 'translate3d(' + lx.toFixed(1) + 'px,' + ly.toFixed(1) + 'px,0)';
        loupeEl.classList.add('is-visible');

        var bgW = boxRect.width * ZOOM;
        var bgH = boxRect.height * ZOOM;
        var posX = -(u * bgW - loupeW * 0.5);
        var posY = -(v * bgH - loupeH * 0.5);

        loupeInner.style.backgroundImage = 'url("' + item.src + '")';
        loupeInner.style.backgroundSize = bgW.toFixed(1) + 'px ' + bgH.toFixed(1) + 'px';
        loupeInner.style.backgroundPosition = posX.toFixed(1) + 'px ' + posY.toFixed(1) + 'px';

        if (loupeTag) loupeTag.textContent = item.code + ' · ' + ZOOM.toFixed(1) + '×';
        if (contactHud) {
          contactHud.textContent = item.code + ' · ' + item.title + ' · ' + item.ratio + ' · ' + item.hex;
        }
      }

      contactStage.addEventListener('pointermove', function (e) {
        updateLoupe(e.clientX, e.clientY);
      });
      contactStage.addEventListener('pointerdown', function (e) {
        updateLoupe(e.clientX, e.clientY);
      });
      contactStage.addEventListener('pointerleave', function () {
        loupeEl.classList.remove('is-visible');
        if (activeCell) {
          activeCell.classList.remove('is-louped');
          activeCell = null;
        }
      });
    }

    /* --- 4.3 Darkroom Optical Inspector & Curtain --- */
    var lightbox = document.getElementById('optical-lightbox');
    var gridSvg = document.getElementById('lightbox-grid-svg');
    var gridBtns = document.querySelectorAll('[data-grid-mode]');
    var optNextBtn = document.getElementById('optical-next-art');
    var optImgColor = document.getElementById('optical-img-color');
    var optImgValue = document.getElementById('optical-img-value');
    var optArtIndex = 1;

    function renderGridOverlay(mode) {
      if (!gridSvg) return;
      if (mode === 'thirds') {
        gridSvg.innerHTML =
          '<g stroke="rgba(255,255,255,0.52)" stroke-width="0.75" fill="none">' +
            '<line x1="33.33%" y1="0" x2="33.33%" y2="100%"/>' +
            '<line x1="66.66%" y1="0" x2="66.66%" y2="100%"/>' +
            '<line x1="0" y1="33.33%" x2="100%" y2="33.33%"/>' +
            '<line x1="0" y1="66.66%" x2="100%" y2="66.66%"/>' +
            '<circle cx="33.33%" cy="33.33%" r="3.5" stroke="rgba(255,255,255,0.85)"/>' +
            '<circle cx="66.66%" cy="33.33%" r="3.5" stroke="rgba(255,255,255,0.85)"/>' +
            '<circle cx="33.33%" cy="66.66%" r="3.5" stroke="rgba(255,255,255,0.85)"/>' +
            '<circle cx="66.66%" cy="66.66%" r="3.5" stroke="rgba(255,255,255,0.85)"/>' +
          '</g>';
      } else if (mode === 'golden') {
        gridSvg.innerHTML =
          '<g stroke="rgba(232,208,166,0.68)" stroke-width="0.9" fill="none">' +
            '<line x1="38.2%" y1="0" x2="38.2%" y2="100%"/>' +
            '<line x1="61.8%" y1="0" x2="61.8%" y2="100%"/>' +
            '<line x1="0" y1="38.2%" x2="100%" y2="38.2%"/>' +
            '<line x1="0" y1="61.8%" x2="100%" y2="61.8%"/>' +
            '<path d="M 0 100 C 0 38.2, 38.2 0, 100 0" vector-effect="non-scaling-stroke" opacity="0.55"/>' +
            '<path d="M 61.8 0 C 61.8 38.2, 76.4 61.8, 100 61.8" vector-effect="non-scaling-stroke" opacity="0.55"/>' +
          '</g>';
      } else {
        gridSvg.innerHTML =
          '<rect x="0" y="0" width="100%" height="12.5%" fill="rgba(4,4,6,0.72)"/>' +
          '<rect x="0" y="87.5%" width="100%" height="12.5%" fill="rgba(4,4,6,0.72)"/>' +
          '<line x1="0" y1="12.5%" x2="100%" y2="12.5%" stroke="rgba(255,255,255,0.45)" stroke-width="0.75"/>' +
          '<line x1="0" y1="87.5%" x2="100%" y2="87.5%" stroke="rgba(255,255,255,0.45)" stroke-width="0.75"/>' +
          '<line x1="50%" y1="45%" x2="50%" y2="55%" stroke="rgba(255,255,255,0.65)" stroke-width="0.75"/>' +
          '<line x1="47%" y1="50%" x2="53%" y2="50%" stroke="rgba(255,255,255,0.65)" stroke-width="0.75"/>';
      }
    }

    renderGridOverlay('thirds');

    gridBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        renderGridOverlay(b.getAttribute('data-grid-mode'));
        gridBtns.forEach(function (x) {
          x.classList.toggle('is-active', x === b);
        });
      });
    });

    if (optNextBtn && optImgColor && optImgValue) {
      optNextBtn.addEventListener('click', function () {
        optArtIndex = (optArtIndex + 1) % 4;
        var s = GALLERY_SCENES[optArtIndex];
        optImgColor.src = s.src;
        optImgValue.src = s.src;
      });
    }

    if (lightbox) {
      var draggingSplit = false;
      function setSplitFromClientX(clientX) {
        var r = lightbox.getBoundingClientRect();
        var pct = Math.max(8, Math.min(92, ((clientX - r.left) / Math.max(1, r.width)) * 100));
        lightbox.style.setProperty('--split', pct.toFixed(2) + '%');
      }
      lightbox.addEventListener('pointerdown', function (e) {
        draggingSplit = true;
        if (lightbox.setPointerCapture) lightbox.setPointerCapture(e.pointerId);
        setSplitFromClientX(e.clientX);
      });
      lightbox.addEventListener('pointermove', function (e) {
        if (!draggingSplit) return;
        setSplitFromClientX(e.clientX);
      });
      lightbox.addEventListener('pointerup', function () {
        draggingSplit = false;
      });
      lightbox.addEventListener('pointercancel', function () {
        draggingSplit = false;
      });
    }

    /* --- 4.4 Physical Tabletop Scatter --- */
    var tabletopStage = document.getElementById('tabletop-stage');
    var scatterBtn = document.getElementById('tabletop-scatter-btn');
    var gatherBtn = document.getElementById('tabletop-gather-btn');
    var tabletopCards = [];
    var topZ = 10;

    var SCATTER_SLOTS = [
      { rx: 0.17, ry: 0.28, rot: -6.5 },
      { rx: 0.48, ry: 0.24, rot: 4.2 },
      { rx: 0.78, ry: 0.30, rot: -3.8 },
      { rx: 0.24, ry: 0.68, rot: 5.4 },
      { rx: 0.54, ry: 0.66, rot: -4.6 },
      { rx: 0.80, ry: 0.68, rot: 7.0 }
    ];

    function layoutTabletop(gathered) {
      if (!tabletopStage || !tabletopCards.length) return;
      var w = tabletopStage.clientWidth || 720;
      var h = tabletopStage.clientHeight || 420;
      tabletopCards.forEach(function (entry, i) {
        var cw = entry.el.offsetWidth || 168;
        var ch = entry.el.offsetHeight || 156;
        var slot = SCATTER_SLOTS[i % SCATTER_SLOTS.length];
        if (gathered) {
          entry.x = w * 0.5 - cw * 0.5 + (i - 2.5) * 4;
          entry.y = h * 0.5 - ch * 0.5 + (i - 2.5) * 2.5;
          entry.rot = (i - 2.5) * 2.4;
        } else {
          entry.x = Math.max(12, Math.min(w - cw - 12, w * slot.rx - cw * 0.5));
          entry.y = Math.max(12, Math.min(h - ch - 12, h * slot.ry - ch * 0.5));
          entry.rot = slot.rot;
        }
        entry.el.style.transform = 'translate3d(' + entry.x.toFixed(1) + 'px,' + entry.y.toFixed(1) + 'px,0) rotate(' + entry.rot.toFixed(1) + 'deg)';
      });
    }

    if (tabletopStage) {
      var tabletopItems = GALLERY_SCENES.slice(0, 6);
      tabletopItems.forEach(function (item, idx) {
        var el = document.createElement('div');
        el.className = 'tabletop-card';
        el.style.zIndex = String(idx + 1);
        el.innerHTML =
          '<img src="' + item.src + '" alt="' + item.title + '" loading="lazy" />' +
          '<div class="tabletop-card-cap"><span>' + item.code + '</span><span>' + item.title + '</span></div>';
        tabletopStage.appendChild(el);

        var entry = { el: el, x: 0, y: 0, rot: SCATTER_SLOTS[idx].rot };
        tabletopCards.push(entry);

        var drag = { active: false, startX: 0, startY: 0, origX: 0, origY: 0 };
        el.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          topZ += 1;
          el.style.zIndex = String(topZ);
          drag.active = true;
          drag.startX = e.clientX;
          drag.startY = e.clientY;
          drag.origX = entry.x;
          drag.origY = entry.y;
          el.classList.add('is-dragging');
          if (el.setPointerCapture) el.setPointerCapture(e.pointerId);
        });
        el.addEventListener('pointermove', function (e) {
          if (!drag.active) return;
          var maxX = Math.max(0, tabletopStage.clientWidth - el.offsetWidth);
          var maxY = Math.max(0, tabletopStage.clientHeight - el.offsetHeight);
          entry.x = Math.max(0, Math.min(maxX, drag.origX + (e.clientX - drag.startX)));
          entry.y = Math.max(0, Math.min(maxY, drag.origY + (e.clientY - drag.startY)));
          el.style.transform = 'translate3d(' + entry.x.toFixed(1) + 'px,' + entry.y.toFixed(1) + 'px,0) rotate(' + (entry.rot * 0.5).toFixed(1) + 'deg) scale(1.03)';
        });
        function endDrag() {
          if (!drag.active) return;
          drag.active = false;
          el.classList.remove('is-dragging');
          el.style.transform = 'translate3d(' + entry.x.toFixed(1) + 'px,' + entry.y.toFixed(1) + 'px,0) rotate(' + entry.rot.toFixed(1) + 'deg)';
        }
        el.addEventListener('pointerup', endDrag);
        el.addEventListener('pointercancel', endDrag);
      });

      layoutTabletop(false);
      window.addEventListener('resize', function () {
        layoutTabletop(false);
      });
    }

    if (scatterBtn) scatterBtn.addEventListener('click', function () { layoutTabletop(false); });
    if (gatherBtn) gatherBtn.addEventListener('click', function () { layoutTabletop(true); });
  }

  /* ------------------------------------------------------------------------
     5. Wing II — Craft Postcard SVG Borders & Swiss Color Slab / Starburst
     ------------------------------------------------------------------------ */
  function buildStampPath(w, h, r, step) {
    var cols = Math.max(6, Math.round((w - r * 4) / step));
    var rows = Math.max(8, Math.round((h - r * 4) / step));
    var sx = (w - r * 4) / cols;
    var sy = (h - r * 4) / rows;
    var d = 'M 0 0 L ' + (r * 2) + ' 0';
    for (var i = 0; i < cols; i++) {
      var cx = r * 2 + i * sx + sx * 0.5;
      d += ' L ' + (cx - r).toFixed(2) + ' 0 A ' + r + ' ' + r + ' 0 0 0 ' + (cx + r).toFixed(2) + ' 0';
    }
    d += ' L ' + w + ' 0 L ' + w + ' ' + (r * 2);
    for (var j = 0; j < rows; j++) {
      var cy = r * 2 + j * sy + sy * 0.5;
      d += ' L ' + w + ' ' + (cy - r).toFixed(2) + ' A ' + r + ' ' + r + ' 0 0 0 ' + w + ' ' + (cy + r).toFixed(2);
    }
    d += ' L ' + w + ' ' + h + ' L ' + (w - r * 2) + ' ' + h;
    for (var k = cols - 1; k >= 0; k--) {
      var bx = r * 2 + k * sx + sx * 0.5;
      d += ' L ' + (bx + r).toFixed(2) + ' ' + h + ' A ' + r + ' ' + r + ' 0 0 0 ' + (bx - r).toFixed(2) + ' ' + h;
    }
    d += ' L 0 ' + h + ' L 0 ' + (h - r * 2);
    for (var m = rows - 1; m >= 0; m--) {
      var ly = r * 2 + m * sy + sy * 0.5;
      d += ' L 0 ' + (ly + r).toFixed(2) + ' A ' + r + ' ' + r + ' 0 0 0 0 ' + (ly - r).toFixed(2);
    }
    return d + ' Z';
  }

  function buildTicketPath(w, h) {
    var y = Math.round(h * 0.72);
    var nr = 11;
    return [
      'M 4 0 H ' + (w - 4) + ' Q ' + w + ' 0 ' + w + ' 4',
      'V ' + (y - nr) + ' A ' + nr + ' ' + nr + ' 0 0 0 ' + w + ' ' + (y + nr),
      'V ' + (h - 4) + ' Q ' + w + ' ' + h + ' ' + (w - 4) + ' ' + h,
      'H 4 Q 0 ' + h + ' 0 ' + (h - 4),
      'V ' + (y + nr) + ' A ' + nr + ' ' + nr + ' 0 0 0 0 ' + (y - nr),
      'V 4 Q 0 0 4 0 Z'
    ].join(' ');
  }

  function buildFilmPath(w, h) {
    var d = 'M 0 0 H ' + w + ' V ' + h + ' H 0 Z';
    var hw = 10, hh = 15, rx = 3, count = 11;
    var margin = 22;
    var step = (h - margin * 2 - hh) / (count - 1);
    for (var i = 0; i < count; i++) {
      var y = margin + i * step;
      [10, w - 10 - hw].forEach(function (x) {
        d += ' M ' + (x + rx) + ' ' + y.toFixed(1) +
          ' H ' + (x + hw - rx) + ' Q ' + (x + hw) + ' ' + y.toFixed(1) + ' ' + (x + hw) + ' ' + (y + rx).toFixed(1) +
          ' V ' + (y + hh - rx).toFixed(1) + ' Q ' + (x + hw) + ' ' + (y + hh).toFixed(1) + ' ' + (x + hw - rx) + ' ' + (y + hh).toFixed(1) +
          ' H ' + (x + rx) + ' Q ' + x + ' ' + (y + hh).toFixed(1) + ' ' + x + ' ' + (y + hh - rx).toFixed(1) +
          ' V ' + (y + rx).toFixed(1) + ' Q ' + x + ' ' + y.toFixed(1) + ' ' + (x + rx) + ' ' + y.toFixed(1) + ' Z';
      });
    }
    return d;
  }

  function buildHangtagPath(w, h) {
    var c = 34;
    var cx = w * 0.5, cy = 24, r = 8;
    var outer = 'M ' + c + ' 0 H ' + (w - c) + ' L ' + w + ' ' + c + ' V ' + (h - 3) + ' Q ' + w + ' ' + h + ' ' + (w - 3) + ' ' + h +
      ' H 3 Q 0 ' + h + ' 0 ' + (h - 3) + ' V ' + c + ' Z';
    var hole = ' M ' + (cx + r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 1 0 ' + (cx - r) + ' ' + cy +
      ' A ' + r + ' ' + r + ' 0 1 0 ' + (cx + r) + ' ' + cy + ' Z';
    return outer + hole;
  }

  function initPostcardStudio() {
    var wrap = document.getElementById('postcard-svg-wrap');
    if (!wrap) return;

    var borderBtns = document.querySelectorAll('[data-craft-border]');
    var paperBtns = document.querySelectorAll('#postcard-paper-dots .paper-dot');
    var currentBorder = 'stamp';
    var currentPaper = 'cotton';

    function renderPostcard() {
      var W = 300, H = 400;
      var p = PAPER_PRESETS[currentPaper] || PAPER_PRESETS.cotton;
      var pathD = '';
      var fillRule = 'nonzero';
      var decor = '';
      var imgBox = { x: 34, y: 38, w: 232, h: 244 };
      var footerY = 334;
      var borderName = 'POSTAGE STAMP';

      if (currentBorder === 'stamp') {
        pathD = buildStampPath(W, H, 5.2, 18);
        decor = '<rect x="20" y="20" width="260" height="360" fill="none" stroke="' + p.line + '" stroke-width="1"/>';
        borderName = 'POSTAGE STAMP';
      } else if (currentBorder === 'ticket') {
        pathD = buildTicketPath(W, H);
        imgBox = { x: 26, y: 26, w: 248, h: 238 };
        footerY = 326;
        decor =
          '<line x1="16" y1="288" x2="284" y2="288" stroke="' + p.line + '" stroke-width="1" stroke-dasharray="4 4"/>' +
          '<text x="26" y="308" font-family="JetBrains Mono, monospace" font-size="8.5" fill="' + p.ink + '" opacity="0.56" letter-spacing="1.4">ADMIT ONE · PIXORY MUSEUM</text>';
        borderName = 'GALLERY TICKET';
      } else if (currentBorder === 'film') {
        pathD = buildFilmPath(W, H);
        fillRule = 'evenodd';
        imgBox = { x: 34, y: 32, w: 232, h: 256 };
        footerY = 338;
        decor =
          '<rect x="33" y="31" width="234" height="258" fill="none" stroke="' + p.line + '" stroke-width="1"/>' +
          '<text x="34" y="21" font-family="JetBrains Mono, monospace" font-size="8" fill="' + p.accent + '" letter-spacing="1.8">35MM · FRAME 04A · ISO 400</text>';
        borderName = '35MM FILM STRIP';
      } else {
        pathD = buildHangtagPath(W, H);
        fillRule = 'evenodd';
        imgBox = { x: 30, y: 56, w: 240, h: 234 };
        footerY = 338;
        decor =
          '<circle cx="150" cy="24" r="11" fill="none" stroke="' + p.line + '" stroke-width="1"/>' +
          '<line x1="30" y1="306" x2="270" y2="306" stroke="' + p.line + '" stroke-width="1"/>';
        borderName = 'ARCHIVAL HANGTAG';
      }

      var palette = HERO_PLATES[0].palette;
      var dotsSvg = palette.map(function (hex, i) {
        return '<circle cx="' + (228 + i * 10) + '" cy="' + (footerY + 12) + '" r="3.2" fill="' + hex + '"/>';
      }).join('');

      wrap.innerHTML =
        '<svg viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Pixory 矢量纸艺明信片预览">' +
          '<defs>' +
            '<clipPath id="pc-img-clip"><rect x="' + imgBox.x + '" y="' + imgBox.y + '" width="' + imgBox.w + '" height="' + imgBox.h + '" rx="1.5"/></clipPath>' +
          '</defs>' +
          '<path d="' + pathD + '" fill="' + p.bg + '" fill-rule="' + fillRule + '" stroke="' + p.line + '" stroke-width="1"/>' +
          decor +
          '<image href="assets/images/gallery-plate-01.webp" x="' + imgBox.x + '" y="' + imgBox.y + '" width="' + imgBox.w + '" height="' + imgBox.h + '" preserveAspectRatio="xMidYMid slice" clip-path="url(#pc-img-clip)"/>' +
          '<rect x="' + imgBox.x + '" y="' + imgBox.y + '" width="' + imgBox.w + '" height="' + imgBox.h + '" fill="none" stroke="' + p.line + '" stroke-width="0.8"/>' +
          '<text x="' + imgBox.x + '" y="' + footerY + '" font-family="Instrument Serif, Noto Serif SC, serif" font-size="16" fill="' + p.ink + '">林汐 · 朝夕手札</text>' +
          '<text x="' + imgBox.x + '" y="' + (footerY + 18) + '" font-family="JetBrains Mono, monospace" font-size="8.5" fill="' + p.ink + '" opacity="0.58" letter-spacing="1">' + borderName + ' · 3:4</text>' +
          dotsSvg +
        '</svg>';
    }

    borderBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        currentBorder = b.getAttribute('data-craft-border') || 'stamp';
        borderBtns.forEach(function (x) { x.classList.toggle('is-active', x === b); });
        renderPostcard();
      });
    });

    paperBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        currentPaper = b.getAttribute('data-paper') || 'cotton';
        paperBtns.forEach(function (x) { x.classList.toggle('is-active', x === b); });
        renderPostcard();
      });
    });

    renderPostcard();
  }

  function initColorLab() {
    var modeBtns = document.querySelectorAll('[data-color-lab]');
    var labPanels = document.querySelectorAll('[data-color-lab-panel]');

    modeBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        var mode = b.getAttribute('data-color-lab');
        modeBtns.forEach(function (x) { x.classList.toggle('is-active', x === b); });
        labPanels.forEach(function (p) {
          p.classList.toggle('is-active', p.getAttribute('data-color-lab-panel') === mode);
        });
      });
    });

    /* --- Swiss Color Slab Draggable Dividers --- */
    var slabBar = document.getElementById('swiss-slab-bar');
    var handleA = document.getElementById('slab-handle-a');
    var handleB = document.getElementById('slab-handle-b');
    var segA = document.getElementById('slab-seg-a');
    var segB = document.getElementById('slab-seg-b');
    var segC = document.getElementById('slab-seg-c');
    var slabResults = document.getElementById('slab-results');

    var splitA = 46;
    var splitB = 78;
    var slabPool = GALLERY_SCENES.slice(0, 4);

    function renderSlab() {
      var wA = Math.round(splitA);
      var wB = Math.round(splitB - splitA);
      var wC = 100 - wA - wB;
      if (segA) { segA.style.width = wA + '%'; segA.innerHTML = '<span>暖金 ' + wA + '%</span>'; }
      if (segB) { segB.style.width = wB + '%'; segB.innerHTML = '<span>靛蓝 ' + wB + '%</span>'; }
      if (segC) { segC.style.width = wC + '%'; segC.innerHTML = '<span>雾青 ' + wC + '%</span>'; }
      if (handleA) handleA.style.left = splitA + '%';
      if (handleB) handleB.style.left = splitB + '%';

      if (!slabResults) return;
      var target = [wA / 100, wB / 100, wC / 100];
      var ranked = slabPool.map(function (item) {
        var dist =
          Math.abs(item.weights[0] - target[0]) +
          Math.abs(item.weights[1] - target[1]) +
          Math.abs(item.weights[2] - target[2]);
        var score = Math.max(42, Math.min(99, Math.round((1 - dist * 0.56) * 100)));
        return { item: item, score: score };
      }).sort(function (a, b) {
        return b.score - a.score;
      });

      slabResults.innerHTML = ranked.map(function (entry, idx) {
        return (
          '<div class="slab-item' + (idx === 0 ? ' is-top' : '') + '">' +
            '<img src="' + entry.item.src + '" alt="' + entry.item.title + '" loading="lazy" />' +
            '<div class="slab-item-meta">' +
              '<span>' + entry.item.title + '</span>' +
              '<span class="slab-item-score">' + entry.score + '%</span>' +
            '</div>' +
          '</div>'
        );
      }).join('');
    }

    function bindDivider(handle, which) {
      if (!handle || !slabBar) return;
      var active = false;
      handle.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        active = true;
        if (handle.setPointerCapture) handle.setPointerCapture(e.pointerId);
      });
      handle.addEventListener('pointermove', function (e) {
        if (!active) return;
        var rect = slabBar.getBoundingClientRect();
        var pct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
        if (which === 'a') {
          splitA = Math.max(14, Math.min(splitB - 14, pct));
        } else {
          splitB = Math.max(splitA + 14, Math.min(86, pct));
        }
        renderSlab();
      });
      var end = function () { active = false; };
      handle.addEventListener('pointerup', end);
      handle.addEventListener('pointercancel', end);
    }

    bindDivider(handleA, 'a');
    bindDivider(handleB, 'b');
    renderSlab();

    /* --- Chromatic Starburst Radar --- */
    var svg = document.getElementById('starburst-svg');
    var zoneBtns = document.querySelectorAll('[data-star-zone]');
    var previewImg = document.getElementById('star-preview-img');
    var previewTitle = document.getElementById('star-preview-title');
    var previewMeta = document.getElementById('star-preview-meta');
    var activeZone = 'all';
    var activeStarId = GALLERY_SCENES[0].id;

    function renderStarburst() {
      if (!svg) return;
      var cx = 120, cy = 120, maxR = 96;
      var activeItem = GALLERY_SCENES.find(function (s) { return s.id === activeStarId; }) || GALLERY_SCENES[0];
      if (activeZone !== 'all' && activeItem.zone !== activeZone) {
        activeItem = GALLERY_SCENES.find(function (s) { return s.zone === activeZone; }) || activeItem;
        activeStarId = activeItem.id;
      }

      var activeRad = (activeItem.hueDeg * Math.PI) / 180;
      var ax = cx + Math.cos(activeRad) * (activeItem.radius * maxR);
      var ay = cy + Math.sin(activeRad) * (activeItem.radius * maxR);

      var rings =
        '<circle cx="120" cy="120" r="96" fill="none" stroke="rgba(255,255,255,0.10)" stroke-width="0.75"/>' +
        '<circle cx="120" cy="120" r="64" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="0.75" stroke-dasharray="2 4"/>' +
        '<circle cx="120" cy="120" r="32" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="0.75"/>' +
        '<line x1="24" y1="120" x2="216" y2="120" stroke="rgba(255,255,255,0.06)" stroke-width="0.75"/>' +
        '<line x1="120" y1="24" x2="120" y2="216" stroke="rgba(255,255,255,0.06)" stroke-width="0.75"/>';

      var radar =
        '<line x1="120" y1="120" x2="' + ax.toFixed(1) + '" y2="' + ay.toFixed(1) + '" stroke="rgba(244,241,234,0.52)" stroke-width="0.75"/>' +
        '<circle cx="' + ax.toFixed(1) + '" cy="' + ay.toFixed(1) + '" r="11" fill="none" stroke="rgba(244,241,234,0.68)" stroke-width="0.8"/>';

      var nodes = GALLERY_SCENES.map(function (s) {
        var rad = (s.hueDeg * Math.PI) / 180;
        var x = cx + Math.cos(rad) * (s.radius * maxR);
        var y = cy + Math.sin(rad) * (s.radius * maxR);
        var inZone = activeZone === 'all' || s.zone === activeZone;
        var isSel = s.id === activeStarId;
        var r = isSel ? 6.2 : 4.5;
        return (
          '<circle class="star-node" data-star-id="' + s.id + '" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + r + '" ' +
          'fill="' + s.hex + '" stroke="' + (isSel ? '#FFFFFF' : 'rgba(255,255,255,0.35)') + '" stroke-width="' + (isSel ? '1.4' : '0.8') + '" ' +
          'opacity="' + (inZone ? '1' : '0.24') + '"/>'
        );
      }).join('');

      svg.innerHTML = rings + radar + nodes;

      svg.querySelectorAll('.star-node').forEach(function (node) {
        node.addEventListener('click', function () {
          activeStarId = node.getAttribute('data-star-id');
          renderStarburst();
        });
      });

      if (previewImg) { previewImg.src = activeItem.src; previewImg.alt = activeItem.title; }
      if (previewTitle) previewTitle.textContent = activeItem.code + ' · ' + activeItem.title;
      if (previewMeta) previewMeta.textContent = activeItem.hex + ' · OKLAB ' + activeItem.hueDeg + '°';
    }

    zoneBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        activeZone = b.getAttribute('data-star-zone') || 'all';
        zoneBtns.forEach(function (x) { x.classList.toggle('is-active', x === b); });
        renderStarburst();
      });
    });

    renderStarburst();
  }

  /* ------------------------------------------------------------------------
     6. Wing III — Parallel Story Branches Interactive Manuscript
     ------------------------------------------------------------------------ */
  function initStoryBranches() {
    var btns = document.querySelectorAll('[data-branch]');
    var replyEl = document.getElementById('branch-reply');
    var diaryEl = document.getElementById('branch-diary');
    if (!btns.length) return;

    function selectBranch(key) {
      var data = STORY_BRANCHES[key] || STORY_BRANCHES.a;
      btns.forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-branch') === key);
      });
      if (replyEl) replyEl.textContent = data.reply;
      if (diaryEl) {
        diaryEl.innerHTML = '<span class="branch-diary-tag">DIARY</span>' + data.diary;
      }
    }

    btns.forEach(function (b) {
      b.addEventListener('click', function () {
        selectBranch(b.getAttribute('data-branch'));
      });
    });
    selectBranch('a');
  }

  /* ------------------------------------------------------------------------
     7. Unified Download Modal, Copy SHA-256 & Live update-version.json Sync
     ------------------------------------------------------------------------ */
  function initReleaseAndDownload() {
    var overlay = document.getElementById('download-modal-overlay');
    var closeBtn = document.getElementById('download-modal-close');
    var triggers = document.querySelectorAll('.download-modal-trigger');

    function openModal() {
      if (!overlay) return;
      overlay.classList.add('is-open');
      overlay.setAttribute('aria-hidden', 'false');
    }
    function closeModal() {
      if (!overlay) return;
      overlay.classList.remove('is-open');
      overlay.setAttribute('aria-hidden', 'true');
    }

    triggers.forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.preventDefault();
        openModal();
      });
    });
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (overlay) {
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) closeModal();
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && overlay && overlay.classList.contains('is-open')) {
        closeModal();
      }
    });

    function bindCopy(btnId, getText) {
      var btn = document.getElementById(btnId);
      if (!btn) return;
      btn.addEventListener('click', function () {
        var text = getText();
        if (!text) return;
        var orig = btn.textContent;
        var done = function () {
          btn.textContent = '已复制';
          setTimeout(function () { btn.textContent = orig; }, 1600);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(done);
        } else {
          done();
        }
      });
    }

    var currentSha = '';
    var currentApkUrl = 'https://mist01.com/downloads/Pixory-v' + DEFAULT_VERSION + '.apk';

    bindCopy('copy-sha-page', function () { return currentSha; });
    bindCopy('copy-sha-modal', function () { return currentSha; });
    bindCopy('copy-link-page', function () { return currentApkUrl; });

    function applyReleaseData(data) {
      var ver = typeof window.__PIXORY_RESOLVE_VER__ === 'function'
        ? window.__PIXORY_RESOLVE_VER__(data)
        : (data.latestVersion || data.version || DEFAULT_VERSION);
      var apkUrl = 'https://mist01.com/downloads/Pixory-v' + ver + '.apk';
      currentApkUrl = apkUrl;
      currentSha = data.sha256 || '';

      var heroVer = document.getElementById('hero-ver-num');
      var dlVer = document.getElementById('dl-ver-num');
      var pageVer = document.getElementById('page-dl-ver');
      var clDate = document.getElementById('changelog-date');
      var dlBtn = document.getElementById('dl-direct-btn');
      var pageDlBtn = document.getElementById('page-dl-direct-btn');
      var dlSha = document.getElementById('dl-sha256');
      var pageSha = document.getElementById('page-dl-sha256');
      var clList = document.getElementById('changelog-list');
      var modalNotes = document.getElementById('modal-changelog-list');

      if (heroVer) heroVer.textContent = 'v' + ver;
      if (dlVer) dlVer.textContent = ver;
      if (pageVer) pageVer.textContent = 'v' + ver;
      if (clDate && data.releaseDate) clDate.textContent = 'RELEASE · ' + data.releaseDate;
      if (dlBtn) dlBtn.href = apkUrl;
      if (pageDlBtn) pageDlBtn.href = apkUrl;
      if (dlSha) dlSha.textContent = currentSha ? 'SHA-256: ' + currentSha : '';
      if (pageSha) pageSha.textContent = currentSha ? 'SHA-256: ' + currentSha : '';

      if (Array.isArray(data.detailLines) && data.detailLines.length > 0) {
        var html = data.detailLines.map(function (line) {
          var div = document.createElement('div');
          div.textContent = line;
          return '<li>' + div.innerHTML + '</li>';
        }).join('');
        if (clList) clList.innerHTML = html;
        if (modalNotes) modalNotes.innerHTML = html;
      }
    }

    var urls = ['update-version.json?v=' + Date.now(), 'https://mist01.com/update-version.json?v=' + Date.now()];
    fetch(urls[0])
      .then(function (r) {
        if (!r.ok) throw new Error('local json missing');
        return r.json();
      })
      .catch(function () {
        return fetch(urls[1]).then(function (r) { return r.json(); });
      })
      .then(applyReleaseData)
      .catch(function () { /* keep static fallback */ });
  }

  document.addEventListener('DOMContentLoaded', function () {
    initThemeAndHeader();
    initHeroPlate();
    initExhibitionHall();
    initPostcardStudio();
    initColorLab();
    initStoryBranches();
    initReleaseAndDownload();
  });
})();
