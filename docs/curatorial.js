/* ==========================================================================
   Pixory — Quiet Studio Controller (Pure Manual Switching, No Auto-Play)
   Zero jargon · Asymmetric Diptych · 32+32 Monospace SHA-256 formatting
   ========================================================================== */
(function () {
  'use strict';

  var DEFAULT_VERSION = '2.9.7';

  var SCENES = [
    {
      index: '01',
      label: '沉浸对话',
      src: 'assets/images/gallery-plate-01.webp',
      alt: 'Pixory 沉浸角色对话界面',
      leftTag: '01 · 陪伴与记忆',
      rightType: 'text',
      rightText: '林汐 · 第 128 天',
      overlay: 'bubble',
      bubbleText: '“风铃响的时候，我记住了你说的话。”'
    },
    {
      index: '02',
      label: '角色画廊',
      src: 'assets/pixory-cultural-archive.png',
      alt: 'Pixory 角色画廊与画册桌台',
      leftTag: '02 · 画册与图库',
      rightType: 'palette',
      palette: ['#7D8B7E', '#C4AF8A', '#39665F', '#D9CFC0', '#232624']
    },
    {
      index: '03',
      label: '记忆分岔',
      src: 'assets/images/gallery-plate-02.webp',
      alt: 'Pixory 平行剧情分支与长期记忆',
      leftTag: '03 · 平行分岔',
      rightType: 'text',
      rightText: '旧线完整留存',
      overlay: 'branch',
      branchText: '平行分岔 · 共 3 幕'
    },
    {
      index: '04',
      label: '本地私密',
      src: 'assets/pixory-dark-archive.png',
      alt: 'Pixory 本地双空间私密存储',
      leftTag: '04 · 本地孤本',
      rightType: 'text',
      rightText: '纯本机离线 · 断网可用'
    }
  ];

  function initTheme() {
    var root = document.documentElement;
    var btn = document.getElementById('theme-toggle');
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    var iconMoon = document.getElementById('icon-theme-moon');
    var iconSun = document.getElementById('icon-theme-sun');

    function apply(mode, persist) {
      var next = mode === 'darkroom' ? 'darkroom' : 'paper';
      root.setAttribute('data-theme', next);
      if (metaTheme) metaTheme.setAttribute('content', next === 'darkroom' ? '#0C0C0F' : '#F6F3EC');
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

  function buildOverlayHtml(scene) {
    if (scene.overlay === 'bubble') {
      return '<div class="plate-whisper-bubble">' + scene.bubbleText + '</div>';
    }
    if (scene.overlay === 'branch') {
      return (
        '<div class="plate-branch-overlay">' +
          '<svg width="42" height="14" viewBox="0 0 42 14" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true">' +
            '<circle cx="4" cy="7" r="2" fill="currentColor" />' +
            '<path d="M6 7H18L26 3H38" />' +
            '<path d="M18 7L26 11H38" opacity="0.45" />' +
            '<circle cx="38" cy="3" r="1.8" fill="currentColor" />' +
          '</svg>' +
          '<span>' + scene.branchText + '</span>' +
        '</div>'
      );
    }
    return '';
  }

  function buildRightMetaHtml(scene) {
    if (scene.rightType === 'palette' && Array.isArray(scene.palette)) {
      return (
        '<div class="plate-palette" aria-hidden="true">' +
          scene.palette.map(function (hex) {
            return '<span class="plate-dot" style="background:' + hex + '"></span>';
          }).join('') +
        '</div>'
      );
    }
    return '<span>' + (scene.rightText || '') + '</span>';
  }

  function initDiptychStage() {
    var stage = document.getElementById('diptych-stage');
    var tabs = document.querySelectorAll('.chapter-tab');
    if (!stage) return;

    var activeIdx = 0;
    var pointerX = 0;
    var pointerY = 0;
    var plateNodes = [];

    SCENES.forEach(function (scene, i) {
      var el = document.createElement('figure');
      el.className = 'diptych-plate';
      el.style.margin = '0';
      el.innerHTML =
        '<div class="plate-art-box">' +
          '<img src="' + scene.src + '" alt="' + scene.alt + '" />' +
          buildOverlayHtml(scene) +
        '</div>' +
        '<figcaption class="plate-meta-row">' +
          '<span class="mono">' + scene.leftTag + '</span>' +
          buildRightMetaHtml(scene) +
        '</figcaption>';

      el.addEventListener('click', function () {
        if (i !== activeIdx) {
          setActive(i);
        }
      });

      stage.appendChild(el);
      plateNodes.push(el);
    });

    function layoutPlates() {
      var n = plateNodes.length;
      var compact = window.innerWidth < 640;
      var offsetX = compact ? 42 : 96;
      var offsetY = compact ? 14 : 26;
      var rx = pointerX * 3.5;
      var ry = -pointerY * 2.5;

      plateNodes.forEach(function (node, i) {
        var nextIdx = (activeIdx + 1) % n;
        var prevIdx = (activeIdx - 1 + n) % n;

        if (i === activeIdx) {
          node.setAttribute('data-role', 'active');
          node.style.transform =
            'translate3d(' + (pointerX * 5).toFixed(1) + 'px,' + (pointerY * 4).toFixed(1) + 'px,24px) ' +
            'rotateX(' + ry.toFixed(2) + 'deg) rotateY(' + (-1.5 + rx).toFixed(2) + 'deg) scale(1)';
        } else if (i === nextIdx) {
          node.setAttribute('data-role', 'next');
          node.style.transform =
            'translate3d(' + offsetX + 'px,' + offsetY + 'px,-90px) rotateY(-5deg) scale(0.86)';
        } else if (i === prevIdx) {
          node.setAttribute('data-role', 'prev');
          node.style.transform = 'translate3d(-72px,-16px,-140px) scale(0.8)';
        } else {
          node.setAttribute('data-role', 'hidden');
          node.style.transform = 'translate3d(0,0,-180px) scale(0.76)';
        }
      });
    }

    function setActive(idx) {
      activeIdx = (idx + SCENES.length) % SCENES.length;
      tabs.forEach(function (tab, i) {
        var active = i === activeIdx;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      layoutPlates();
    }

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        var idx = parseInt(tab.getAttribute('data-scene') || '0', 10);
        setActive(idx);
      });
    });

    /* Subtle desktop mouse parallax */
    window.addEventListener('mousemove', function (e) {
      pointerX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      pointerY = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      layoutPlates();
    });

    /* Gentle horizontal swipe & keyboard arrows — strictly manual */
    var swipeStartX = 0;
    var swiping = false;
    stage.addEventListener('pointerdown', function (e) {
      swiping = true;
      swipeStartX = e.clientX;
    });
    stage.addEventListener('pointerup', function (e) {
      if (!swiping) return;
      swiping = false;
      var dx = e.clientX - swipeStartX;
      if (Math.abs(dx) > 48) {
        setActive(dx < 0 ? activeIdx + 1 : activeIdx - 1);
      }
    });

    var wheelLock = false;
    stage.addEventListener('wheel', function (e) {
      if (wheelLock) return;
      var delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) > 22) {
        wheelLock = true;
        setActive(delta > 0 ? activeIdx + 1 : activeIdx - 1);
        setTimeout(function () { wheelLock = false; }, 460);
      }
    }, { passive: true });

    document.addEventListener('keydown', function (e) {
      var overlay = document.getElementById('download-modal-overlay');
      if (overlay && overlay.classList.contains('is-open')) return;
      if (e.key === 'ArrowRight') setActive(activeIdx + 1);
      if (e.key === 'ArrowLeft') setActive(activeIdx - 1);
    });

    window.addEventListener('resize', layoutPlates);
    setActive(0);
  }

  function formatShaTwoLines(sha) {
    if (!sha) return '';
    var clean = String(sha).trim();
    if (clean.length === 64) {
      return clean.slice(0, 32) + '\n' + clean.slice(32);
    }
    return clean;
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
      if (dlSha) {
        dlSha.textContent = currentSha ? 'SHA-256\n' + formatShaTwoLines(currentSha) : '';
      }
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
    initDiptychStage();
    initDownloadModal();
  });
})();
