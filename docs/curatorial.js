/* ==========================================================================
   Pixory — Silent Curatorial Gallery Controller
   Minimal words · Atmospheric 3D plate depth · Proof loupe · Light curtain
   ========================================================================== */
(function () {
  'use strict';

  var DEFAULT_VERSION = '2.9.7';

  var ARTWORKS = [
    {
      code: 'NO. 01',
      label: '朝夕',
      src: 'assets/images/gallery-plate-01.webp',
      palette: ['#D7C3AA', '#8F7B66', '#465A6E', '#EAE3D6'],
      quote: '“今天散步听见风铃响，忽然想起你上周说喜欢雨后的味道。”',
      stamp: 'NO.01 · 伴聊记忆'
    },
    {
      code: 'NO. 02',
      label: '分岔',
      src: 'assets/images/gallery-plate-02.webp',
      palette: ['#C89A69', '#5E7C94', '#E1C8A8', '#25262B'],
      quote: '“随时拨动某句对白，让故事长出另一条平行脉络，旧回忆依然完好。”',
      stamp: 'NO.02 · 平行手稿'
    },
    {
      code: 'NO. 03',
      label: '画室',
      src: 'assets/images/gallery-plate-03.webp',
      palette: ['#8C7CA0', '#D9C8B6', '#564969', '#EAE6DE'],
      quote: '“把偏爱的原画、短片与设定收进同一册画卷，在安静的光影里翻看。”',
      stamp: 'NO.03 · 展厅画册'
    },
    {
      code: 'NO. 04',
      label: '私藏',
      src: 'assets/images/gallery-plate-04.webp',
      palette: ['#98AE9F', '#B68A52', '#5D7A6C', '#E4E2DC'],
      quote: '“不经任何云端，不上传服务器。你的偏爱与软肋，只留在自己掌心。”',
      stamp: 'NO.04 · 本地孤本'
    },
    {
      code: 'NO. 05',
      label: '晨间',
      src: 'assets/pixory-cultural-archive.png',
      palette: ['#7D8B7E', '#C4AF8A', '#2F332E', '#E8E3D9'],
      quote: '“窗影落在纸面色卡与底片袋上，每一张藏品都保留原始质地。”',
      stamp: 'NO.05 · 档案案头'
    },
    {
      code: 'NO. 06',
      label: '暗房',
      src: 'assets/pixory-dark-archive.png',
      palette: ['#5D2224', '#B79B68', '#191D1C', '#D8D1C4'],
      quote: '“关掉喧嚣后留在纯黑暗房里，借一枚光学放大镜慢慢挑片。”',
      stamp: 'NO.06 · 深夜暗房'
    }
  ];

  var PAPER_PRESETS = {
    cotton: { bg: '#F7F4EC', ink: '#1C1B18', line: 'rgba(28, 27, 24, 0.13)', mat: 'rgba(28, 27, 24, 0.035)', accent: '#8A6B47' },
    coldwhite: { bg: '#F7F9FB', ink: '#1A1D22', line: 'rgba(26, 29, 34, 0.12)', mat: 'rgba(26, 29, 34, 0.03)', accent: '#4F667E' },
    terracotta: { bg: '#EFE2DD', ink: '#291E1C', line: 'rgba(41, 30, 28, 0.14)', mat: 'rgba(41, 30, 28, 0.04)', accent: '#8E5748' },
    darkroom: { bg: '#151519', ink: '#EEEAE1', line: 'rgba(238, 234, 225, 0.14)', mat: 'rgba(255, 255, 255, 0.035)', accent: '#C5A375' }
  };

  function initTheme() {
    var root = document.documentElement;
    var btn = document.getElementById('theme-toggle');
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    var iconMoon = document.getElementById('icon-theme-moon');
    var iconSun = document.getElementById('icon-theme-sun');

    function apply(mode, persist) {
      var next = mode === 'darkroom' ? 'darkroom' : 'paper';
      root.setAttribute('data-theme', next);
      if (metaTheme) metaTheme.setAttribute('content', next === 'darkroom' ? '#0C0C0F' : '#F7F4ED');
      if (iconMoon && iconSun) {
        iconMoon.style.display = next === 'darkroom' ? 'none' : 'block';
        iconSun.style.display = next === 'darkroom' ? 'block' : 'none';
      }
      if (persist) {
        try { localStorage.setItem('pixory_site_theme', next); } catch (e) {}
      }
    }

    var saved = 'paper';
    try { saved = localStorage.getItem('pixory_site_theme') || 'paper'; } catch (e) {}
    apply(saved, false);

    if (btn) {
      btn.addEventListener('click', function () {
        apply(root.getAttribute('data-theme') === 'darkroom' ? 'paper' : 'darkroom', true);
      });
    }
  }

  function initGallery() {
    var carousel = document.getElementById('depth-carousel');
    var chapterBtns = document.querySelectorAll('.chapter-tab');
    var paperDots = document.querySelectorAll('#paper-dots .paper-dot');
    var paperDotsWrap = document.getElementById('paper-dots');
    var modeBtns = document.querySelectorAll('.mode-btn');
    var stageModes = document.querySelectorAll('.stage-mode');
    var lightImgA = document.getElementById('light-img-a');
    var lightImgB = document.getElementById('light-img-b');

    var activeIdx = 0;
    var activeMode = 'folio';
    var activePaper = 'cotton';
    var pointerX = 0;
    var pointerY = 0;
    var plateSlots = [];

    if (carousel) {
      ARTWORKS.forEach(function (art, i) {
        var slot = document.createElement('div');
        slot.className = 'depth-plate-slot';
        slot.innerHTML =
          '<div class="plate-flip-body">' +
            '<div class="plate-face">' +
              '<div class="plate-mat">' +
                '<img src="' + art.src + '" alt="' + art.label + '" />' +
              '</div>' +
              '<div class="plate-min-foot">' +
                '<span>' + art.code + '</span>' +
                '<div class="plate-swatches">' +
                  art.palette.map(function (c) {
                    return '<span class="plate-swatch" style="background:' + c + '"></span>';
                  }).join('') +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="plate-face plate-face--back">' +
              '<div class="mono" style="font-size:10px;opacity:.55;letter-spacing:.12em">' + art.stamp + '</div>' +
              '<blockquote class="plate-back-quote">' + art.quote + '</blockquote>' +
              '<svg class="plate-postmark" viewBox="0 0 80 80" fill="none" stroke="currentColor" aria-hidden="true">' +
                '<circle cx="40" cy="40" r="32" stroke-width="1"/>' +
                '<circle cx="40" cy="40" r="24" stroke-width="0.7" stroke-dasharray="2.5 2.5"/>' +
                '<text x="40" y="42" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="7" fill="currentColor" stroke="none">PIXORY</text>' +
              '</svg>' +
            '</div>' +
          '</div>';

        slot.addEventListener('click', function () {
          if (i === activeIdx) {
            slot.classList.toggle('is-flipped');
          } else {
            setActive(i);
          }
        });

        carousel.appendChild(slot);
        plateSlots.push(slot);
      });
    }

    function applyPaper(key) {
      activePaper = key;
      var preset = PAPER_PRESETS[key] || PAPER_PRESETS.cotton;
      plateSlots.forEach(function (slot) {
        slot.style.setProperty('--plate-bg', preset.bg);
        slot.style.setProperty('--plate-ink', preset.ink);
        slot.style.setProperty('--plate-line', preset.line);
        slot.style.setProperty('--plate-mat', preset.mat);
        slot.style.setProperty('--plate-accent', preset.accent);
      });
      paperDots.forEach(function (d) {
        d.classList.toggle('is-active', d.getAttribute('data-paper') === key);
      });
    }

    function layoutPlates() {
      var n = plateSlots.length;
      if (!n) return;
      var isCompact = window.innerWidth < 640;
      var stepX = isCompact ? 54 : 112;
      var rx = pointerX * 5.5;
      var ry = -pointerY * 4.0;

      plateSlots.forEach(function (slot, i) {
        var rel = i - activeIdx;
        if (rel > n / 2) rel -= n;
        if (rel < -n / 2) rel += n;

        var attr = Math.abs(rel) <= 2 ? String(rel) : 'hidden';
        slot.setAttribute('data-offset', attr);

        if (rel === 0) {
          slot.style.transform =
            'translate3d(' + (pointerX * 8).toFixed(1) + 'px,' + (pointerY * 6).toFixed(1) + 'px,40px) ' +
            'rotateX(' + ry.toFixed(2) + 'deg) rotateY(' + (-3 + rx).toFixed(2) + 'deg) scale(1)';
        } else if (attr !== 'hidden') {
          var tx = rel * stepX + (rel > 0 ? 18 : -18);
          var tz = -Math.abs(rel) * 90;
          var rotY = rel * -16;
          var sc = Math.max(0.72, 1 - Math.abs(rel) * 0.13);
          slot.style.transform =
            'translate3d(' + tx + 'px,' + (Math.abs(rel) * 8) + 'px,' + tz + 'px) rotateY(' + rotY + 'deg) scale(' + sc.toFixed(2) + ')';
        } else {
          slot.style.transform = 'translate3d(0,0,-240px) scale(0.66)';
        }
      });
    }

    function setActive(idx) {
      activeIdx = (idx + ARTWORKS.length) % ARTWORKS.length;
      plateSlots.forEach(function (s, i) {
        if (i !== activeIdx) s.classList.remove('is-flipped');
      });
      chapterBtns.forEach(function (b, i) {
        b.classList.toggle('is-active', i === activeIdx % 4);
      });
      var art = ARTWORKS[activeIdx];
      if (lightImgA) lightImgA.src = art.src;
      if (lightImgB) lightImgB.src = art.src;
      layoutPlates();
    }

    chapterBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        var idx = parseInt(b.getAttribute('data-plate') || '0', 10);
        setActive(idx);
      });
    });

    paperDots.forEach(function (d) {
      d.addEventListener('click', function () {
        applyPaper(d.getAttribute('data-paper') || 'cotton');
      });
    });

    modeBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        activeMode = b.getAttribute('data-mode') || 'folio';
        modeBtns.forEach(function (x) { x.classList.toggle('is-active', x === b); });
        stageModes.forEach(function (m) {
          m.classList.toggle('is-active', m.getAttribute('data-stage-mode') === activeMode);
        });
        if (paperDotsWrap) {
          paperDotsWrap.classList.toggle('is-muted', activeMode !== 'folio');
        }
      });
    });

    var galleryStage = document.getElementById('gallery-stage');
    if (galleryStage) {
      window.addEventListener('mousemove', function (e) {
        pointerX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        pointerY = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
        if (activeMode === 'folio') layoutPlates();
      });

      var swipeStartX = 0;
      var swiping = false;
      if (carousel) {
        carousel.addEventListener('pointerdown', function (e) {
          swiping = true;
          swipeStartX = e.clientX;
        });
        carousel.addEventListener('pointerup', function (e) {
          if (!swiping) return;
          swiping = false;
          var dx = e.clientX - swipeStartX;
          if (Math.abs(dx) > 48) {
            setActive(dx < 0 ? activeIdx + 1 : activeIdx - 1);
          }
        });
      }

      var wheelLock = false;
      galleryStage.addEventListener('wheel', function (e) {
        if (activeMode !== 'folio' || wheelLock) return;
        var d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(d) > 20) {
          wheelLock = true;
          setActive(d > 0 ? activeIdx + 1 : activeIdx - 1);
          setTimeout(function () { wheelLock = false; }, 480);
        }
      }, { passive: true });
    }

    window.addEventListener('resize', layoutPlates);

    /* Mode 2: 35mm Proof Sheet & Loupe */
    var proofStage = document.getElementById('proof-sheet-wrap');
    var proofGrid = document.getElementById('proof-grid');
    var loupeEl = document.getElementById('optical-loupe');
    var loupeInner = document.getElementById('optical-loupe-inner');

    if (proofGrid) {
      proofGrid.innerHTML = ARTWORKS.map(function (art, i) {
        return (
          '<div class="proof-cell" data-proof-idx="' + i + '">' +
            '<div class="proof-frame"><img src="' + art.src + '" alt="' + art.label + '" /></div>' +
            '<div class="proof-num">0' + (i + 1) + 'A</div>' +
          '</div>'
        );
      }).join('');
    }

    if (proofStage && loupeEl && loupeInner) {
      var activeCell = null;
      var ZOOM = 2.2;

      function moveLoupe(cx, cy) {
        var stageRect = proofStage.getBoundingClientRect();
        var el = document.elementFromPoint(cx, cy);
        var cell = el ? el.closest('.proof-cell') : null;
        if (!cell) {
          loupeEl.classList.remove('is-visible');
          if (activeCell) { activeCell.classList.remove('is-louped'); activeCell = null; }
          return;
        }
        if (activeCell !== cell) {
          if (activeCell) activeCell.classList.remove('is-louped');
          activeCell = cell;
          activeCell.classList.add('is-louped');
        }
        var idx = parseInt(cell.getAttribute('data-proof-idx') || '0', 10);
        var art = ARTWORKS[idx];
        var box = cell.querySelector('.proof-frame');
        if (!box || !art) return;

        var br = box.getBoundingClientRect();
        var u = Math.max(0, Math.min(1, (cx - br.left) / Math.max(1, br.width)));
        var v = Math.max(0, Math.min(1, (cy - br.top) / Math.max(1, br.height)));
        var lw = loupeEl.offsetWidth || 138;
        var lh = loupeEl.offsetHeight || 138;
        var lx = Math.max(8, Math.min(stageRect.width - lw - 8, cx - stageRect.left - lw * 0.5));
        var ly = cx ? Math.max(8, Math.min(stageRect.height - lh - 8, cy - stageRect.top - lh - 14)) : 8;
        if (cy - stageRect.top - lh - 14 < 8) {
          ly = Math.min(stageRect.height - lh - 8, cy - stageRect.top + 18);
        }

        loupeEl.style.transform = 'translate3d(' + lx.toFixed(1) + 'px,' + ly.toFixed(1) + 'px,0)';
        loupeEl.classList.add('is-visible');

        var bgW = br.width * ZOOM;
        var bgH = br.height * ZOOM;
        loupeInner.style.backgroundImage = 'url("' + art.src + '")';
        loupeInner.style.backgroundSize = bgW.toFixed(1) + 'px ' + bgH.toFixed(1) + 'px';
        loupeInner.style.backgroundPosition = (-(u * bgW - lw * 0.5)).toFixed(1) + 'px ' + (-(v * bgH - lh * 0.5)).toFixed(1) + 'px';
      }

      proofStage.addEventListener('pointermove', function (e) { moveLoupe(e.clientX, e.clientY); });
      proofStage.addEventListener('pointerdown', function (e) { moveLoupe(e.clientX, e.clientY); });
      proofStage.addEventListener('pointerleave', function () {
        loupeEl.classList.remove('is-visible');
        if (activeCell) { activeCell.classList.remove('is-louped'); activeCell = null; }
      });
    }

    /* Mode 3: Silent Komorebi & Value Curtain */
    var curtainBox = document.getElementById('light-curtain-box');
    if (curtainBox) {
      var dragging = false;
      function updateSplit(cx) {
        var r = curtainBox.getBoundingClientRect();
        var pct = Math.max(8, Math.min(92, ((cx - r.left) / Math.max(1, r.width)) * 100));
        curtainBox.style.setProperty('--split', pct.toFixed(2) + '%');
      }
      curtainBox.addEventListener('pointerdown', function (e) {
        dragging = true;
        if (curtainBox.setPointerCapture) curtainBox.setPointerCapture(e.pointerId);
        updateSplit(e.clientX);
      });
      curtainBox.addEventListener('pointermove', function (e) { if (dragging) updateSplit(e.clientX); });
      curtainBox.addEventListener('pointerup', function () { dragging = false; });
      curtainBox.addEventListener('pointercancel', function () { dragging = false; });
    }

    applyPaper('cotton');
    setActive(0);
  }

  function initDownloadModal() {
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
      if (e.key === 'Escape' && overlay && overlay.classList.contains('is-open')) closeModal();
    });

    var currentSha = '';
    var copyBtn = document.getElementById('copy-sha-modal');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        if (!currentSha) return;
        var orig = copyBtn.textContent;
        var done = function () {
          copyBtn.textContent = '已复制';
          setTimeout(function () { copyBtn.textContent = orig; }, 1600);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(currentSha).then(done).catch(done);
        } else {
          done();
        }
      });
    }

    function applyData(data) {
      var ver = typeof window.__PIXORY_RESOLVE_VER__ === 'function'
        ? window.__PIXORY_RESOLVE_VER__(data)
        : (data.latestVersion || data.version || DEFAULT_VERSION);
      var apkUrl = 'https://mist01.com/downloads/Pixory-v' + ver + '.apk';
      currentSha = data.sha256 || '';

      var heroVer = document.getElementById('hero-ver-num');
      var dlVer = document.getElementById('dl-ver-num');
      var dlBtn = document.getElementById('dl-direct-btn');
      var dlSha = document.getElementById('dl-sha256');

      if (heroVer) heroVer.textContent = 'v' + ver;
      if (dlVer) dlVer.textContent = ver;
      if (dlBtn) dlBtn.href = apkUrl;
      if (dlSha) dlSha.textContent = currentSha ? 'SHA-256: ' + currentSha : '';
    }

    fetch('update-version.json?v=' + Date.now())
      .then(function (r) { if (!r.ok) throw new Error('local'); return r.json(); })
      .catch(function () { return fetch('https://mist01.com/update-version.json?v=' + Date.now()).then(function (r) { return r.json(); }); })
      .then(applyData)
      .catch(function () {});

    if (new URLSearchParams(window.location.search).get('download') === '1') {
      openModal();
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    initTheme();
    initGallery();
    initDownloadModal();
  });
})();
