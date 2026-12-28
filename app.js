/**
 * 2026赛季懂球帝足坛MVP评选 · 双模块分页交互引擎 (同时驱动 方案①顶部双栏导航版 & 方案②底部双栏TabBar版)
 * 核心结构：
 * 1. 仅保留【投票主场】与【实时榜单】两大核心模块；
 * 2. 【实时榜单】领奖台下显示单行热评，直接抓取所绑定的懂球帝跳转文章 (article_id) 评论区内容；
 * 3. 内置懂球帝客户端 WebViewJavascriptBridge (getUserInfo + dongqiudi:///native/login) 真实端内鉴权适配；
 * 4. 每个懂球帝账号限投一次，每次最多投给三名球员；三维权重：球迷票数 50% + 官方评分 25% + D站球迷评分 25%。
 */

(function () {
  const STORAGE_KEY = 'dqd_mvp_2026_live_v55';
  const LOCAL_ADMIN_CFG_KEY = 'dqd_mvp_2026_admin_local_cfg_v55';
  const CLIENT_ID_KEY = 'dqd_mvp_2026_preview_cid';
  const DATA = window.MVP_DATA;
  const BASE_CANDIDATES_SNAPSHOT = JSON.parse(JSON.stringify(DATA.candidates));
  const FORMULA = window.MVP_FORMULA;
  const MAX_ACCOUNT_VOTES = (DATA.meta && DATA.meta.maxVotesPerAccount) || 3;
  const IS_IN_DQD_APP = /NewsApp/i.test(navigator.userAgent || '');
  const IS_PROD_VIEW =
    (document.body && document.body.dataset && document.body.dataset.mode === 'prod') ||
    /[?&]prod=1\b/.test(window.location.search || '');
  const IS_MOBILE_TOUCH = /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent || '');

  const DEPLOY_CFG = window.MVP_DEPLOY_CONFIG || {};
  const CDN_BASE = String(DEPLOY_CFG.cdnBase || '').replace(/\/+$/, '');
  const API_BASE = String(DEPLOY_CFG.apiBase || '').replace(/\/+$/, '');
  let liveApiBase = API_BASE;
  let lastRepoApiRefreshTs = 0;

  async function refreshLiveApiBaseFromRepo() {
    return liveApiBase;
  }

  function resolveAssetUrl(relPath) {
    if (!relPath) return '';
    if (/^(https?:|data:|blob:)/i.test(relPath)) return relPath;
    return CDN_BASE ? `${CDN_BASE}/${String(relPath).replace(/^\.?\//, '')}` : relPath;
  }

  // 单流极速首屏图包加载器（利用新加坡 Cloudflare CDN 320KB/s 单流吞吐一次性拉完首屏全部 12 张图，彻底规避 12 次独立慢启动握手）
  const TRANSPARENT_1PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const SUPA_CDN_PACK_BASE = 'https://hhbhszxclkmdzsgbjkma.supabase.co/storage/v1/object/public/mvp-assets/v9';
  let fastPackFailed = false;
  let rankAvaPackRequested = false;

  function hydrateFastPackImages() {
    const pack = window.__MVP_FAST_IMGS;
    if (!pack) return;
    if (pack.logo_white) {
      document.querySelectorAll('img.dp-official-logo').forEach((el) => {
        if (el.src !== pack.logo_white) el.src = pack.logo_white;
      });
      if (dqdBrandLogoImg && dqdBrandLogoImg.src !== pack.logo_white) {
        dqdBrandLogoImg.src = pack.logo_white;
      }
    }
    if (pack.hero_mural) {
      document.querySelectorAll('img.dp-hero-mural-img').forEach((el) => {
        if (el.src !== pack.hero_mural) el.src = pack.hero_mural;
      });
    }
    document.querySelectorAll('img[data-fast-key]').forEach((img) => {
      const k = img.dataset.fastKey;
      if (k && pack[k] && img.src !== pack[k]) {
        img.src = pack[k];
      }
    });
  }

  function loadScriptWithFallback(primaryUrl, fallbackUrl, onAllFailed) {
    let settled = false;
    const tryFallback = () => {
      if (settled) return;
      const s2 = document.createElement('script');
      s2.async = true;
      s2.src = fallbackUrl;
      s2.onload = () => {
        settled = true;
        hydrateFastPackImages();
      };
      s2.onerror = () => {
        if (!settled && onAllFailed) onAllFailed();
      };
      document.head.appendChild(s2);
    };

    const s1 = document.createElement('script');
    s1.async = true;
    s1.src = primaryUrl;
    const backupTimer = setTimeout(() => {
      if (!settled) tryFallback();
    }, 4500);
    s1.onload = () => {
      settled = true;
      clearTimeout(backupTimer);
      hydrateFastPackImages();
    };
    s1.onerror = () => {
      clearTimeout(backupTimer);
      tryFallback();
    };
    document.head.appendChild(s1);
  }

  function ensureRankAvatarsPackLoaded() {
    if (rankAvaPackRequested) return;
    if (window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS['ava:yamal']) return;
    rankAvaPackRequested = true;
    const isLocalHost = (window.location.protocol === 'file:' || !window.location.hostname || /^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(window.location.hostname || ''));
    const primary = isLocalHost ? './assets/rank-avatars.js?v=9.1' : `${SUPA_CDN_PACK_BASE}/rank-avatars-v91.js`;
    const fallback = './assets/rank-avatars.js?v=9.1';
    loadScriptWithFallback(primary, fallback, () => {
      document.querySelectorAll('img[data-fallback-src]').forEach((img) => {
        if (img.src === TRANSPARENT_1PX && img.dataset.fallbackSrc) {
          img.src = img.dataset.fallbackSrc;
        }
      });
    });
  }

  window.addEventListener('mvp:fast-imgs', hydrateFastPackImages);

  (function bootstrapFirstScreenImagePack() {
    if (window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS['card:yamal']) {
      setTimeout(hydrateFastPackImages, 0);
      return;
    }
    const isLocalHost = (window.location.protocol === 'file:' || !window.location.hostname || /^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(window.location.hostname || ''));
    const primary = isLocalHost ? './assets/first-screen-imgs.js?v=9.1' : `${SUPA_CDN_PACK_BASE}/first-screen-imgs-v91.js`;
    const fallback = './assets/first-screen-imgs.js?v=9.1';
    loadScriptWithFallback(primary, fallback, () => {
      fastPackFailed = true;
      document.querySelectorAll('img[data-fallback-src]').forEach((img) => {
        if (img.dataset.fallbackSrc) img.src = img.dataset.fallbackSrc;
      });
    });
  })();

  // 单张兜底云端 CDN 容灾（零个人仓库标识）
  const BACKUP_ASSET_CDNS = [];

  function extractRelativeAssetPath(urlStr) {
    if (!urlStr || String(urlStr).startsWith('data:')) return '';
    const m = String(urlStr).match(/(?:^|\/)(assets\/[^?#]+)(\?[^#]*)?/);
    return m ? m[1] + (m[2] || '') : '';
  }

  function failoverImgToNextCdn(imgEl) {
    if (!imgEl || imgEl.tagName !== 'IMG') return;
    const rel = imgEl.dataset.relAsset || extractRelativeAssetPath(imgEl.getAttribute('src') || imgEl.src);
    if (!rel) return;
    imgEl.dataset.relAsset = rel;
    const step = Number(imgEl.dataset.cdnStep || '0');
    if (step >= BACKUP_ASSET_CDNS.length) return;
    imgEl.dataset.cdnStep = String(step + 1);
    imgEl.src = `${BACKUP_ASSET_CDNS[step]}/${rel}`;
  }

  window.addEventListener(
    'error',
    (ev) => {
      const target = ev && ev.target;
      if (target && target.tagName === 'IMG') {
        failoverImgToNextCdn(target);
      }
    },
    true
  );

  function resolveApiUrl(apiPath) {
    const host = String(window.location.hostname || '');
    // 若当前直接通过实测隧道域名 (*.lhr.life / *.trycloudflare.com) 或本机/局域网访问，直接走同源接口零跨域延迟
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /\.(lhr\.life|localhost\.run|trycloudflare\.com)$/i.test(host)
    ) {
      return apiPath;
    }
    return `${liveApiBase}${apiPath}`;
  }

  // 若配置了独立 CDN 域名，自动将页面内静态品牌图与顶部剪影底衬切换至 CDN 地址
  if (CDN_BASE) {
    document.querySelectorAll('img.dp-hero-mural-img, img.dp-official-logo').forEach((imgEl) => {
      const rawSrc = imgEl.getAttribute('src');
      if (rawSrc && rawSrc.startsWith('./assets/')) {
        imgEl.src = resolveAssetUrl(rawSrc);
      }
    });
    document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((linkEl) => {
      const rawHref = linkEl.getAttribute('href');
      if (rawHref && rawHref.startsWith('./assets/')) {
        linkEl.href = resolveAssetUrl(rawHref);
      }
    });
  }

  // 预加载官方懂球帝横版绿标白字 Logo 供分享海报 Canvas 原比例绘制
  const dqdBrandLogoImg = new Image();
  const brandLogoUrl = resolveAssetUrl('./assets/brand/dqd-logo-white.png');
  if (/^https?:\/\//i.test(brandLogoUrl) && !brandLogoUrl.startsWith(window.location.origin)) {
    dqdBrandLogoImg.crossOrigin = 'anonymous';
  }
  dqdBrandLogoImg.src = brandLogoUrl;

  function getOrCreatePreviewClientId() {
    try {
      let cid = localStorage.getItem(CLIENT_ID_KEY);
      if (!cid) {
        cid = 'cid_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
        localStorage.setItem(CLIENT_ID_KEY, cid);
      }
      return cid;
    } catch (e) {
      return 'cid_fallback';
    }
  }
  const PREVIEW_CLIENT_ID = getOrCreatePreviewClientId();

  const START_ZERO_OFFLINE = Boolean(DEPLOY_CFG.startFromZeroWhenOffline);
  const defaultVotes = {};
  DATA.candidates.forEach((c) => {
    defaultVotes[c.id] = START_ZERO_OFFLINE ? 0 : c.initialVotes;
  });

  const saved = loadSavedState();
  const rawHashPage = (location.hash || '').replace('#', '');
  const validPages = ['vote', 'rank'];
  const initialPage = rawHashPage === 'community' ? 'rank' : validPages.includes(rawHashPage) ? rawHashPage : 'vote';

  function resolveInitialPicksFromQuery(alreadyVotedIds) {
    if (Array.isArray(alreadyVotedIds) && alreadyVotedIds.length > 0) return [];
    try {
      const params = new URLSearchParams(window.location.search || '');
      const rawPicks = params.get('picks') || '';
      if (!rawPicks) return [];
      const validIdSet = new Set(DATA.candidates.map((c) => c.id));
      const picked = [];
      rawPicks.split(',').forEach((item) => {
        const id = item.trim();
        if (validIdSet.has(id) && !picked.includes(id) && picked.length < MAX_ACCOUNT_VOTES) {
          picked.push(id);
        }
      });
      if (picked.length > 0) {
        params.delete('picks');
        const nextQuery = params.toString();
        const nextUrl = window.location.pathname + (nextQuery ? `?${nextQuery}` : '') + (window.location.hash || '');
        history.replaceState(null, '', nextUrl);
      }
      return picked;
    } catch (_) {
      return [];
    }
  }

  const systemPrefersDark =
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;

  const __INIT_QUERY__ = (() => {
    try {
      return new URLSearchParams(window.location.search || '');
    } catch (_) {
      return new URLSearchParams();
    }
  })();
  const IS_FINALE_PREVIEW =
    __INIT_QUERY__.get('finale') === '1' ||
    __INIT_QUERY__.get('stage') === 'finale' ||
    __INIT_QUERY__.get('settlement') === '1';
  const PREVIEW_WINNER_ID =
    IS_FINALE_PREVIEW && __INIT_QUERY__.get('winner')
      ? __INIT_QUERY__.get('winner').trim().toLowerCase()
      : '';

  const state = {
    theme: 'dark',
    activePage: initialPage,
    stage: IS_FINALE_PREVIEW ? 'finale' : IS_PROD_VIEW ? 'voting' : saved.stage || 'voting',
    env: IS_IN_DQD_APP ? 'app_guest' : 'app_logged', // 'app_logged' | 'app_guest' | 'wechat'
    dqdAuth: {
      inApp: IS_IN_DQD_APP,
      authorization: '',
      uuid: ''
    },
    dqdUser: {
      uid: '',
      username: '',
      avatar: '',
      isLogged: false
    },
    articleId: resolveBoundArticleId(),
    danmakuLiveSynced: false,
    leaderboardTab: 'overall',                       // 'overall' | 'fan' | 'official' | 'dqd'
    expandedPlayerId: null,                          // 当前在【年度数据】页展开查看多维图的球员 ID
    annualScope: 'both',                             // 'both' | 'club' | 'nt'
    posFilter: 'ALL',                                // 'ALL' | 'FW' | 'MID_DEF'
    votesById: saved.votesById || { ...defaultVotes },
    participantCount:
      saved.participantCount != null
        ? saved.participantCount
        : START_ZERO_OFFLINE
        ? 0
        : DATA.meta.baseParticipantCount,
    myReviewerNo: saved.myReviewerNo || null,
    votedIds: saved.votedIds || [],
    selectedCart: resolveInitialPicksFromQuery(saved.votedIds || []),
    danmakuPaused: false,
    danmaku: JSON.parse(JSON.stringify(DATA.initialDanmaku || [])),
    standings: null
  };

  function resolveBoundArticleId() {
    try {
      const params = new URLSearchParams(window.location.search || '');
      const fromQuery = params.get('article_id') || params.get('articleId') || params.get('aid');
      if (fromQuery && /^\d+$/.test(fromQuery.trim())) {
        return fromQuery.trim();
      }
      const refMatch = String(document.referrer || '').match(/(?:news\/|article_?id=)(\d{5,12})/i);
      if (refMatch && refMatch[1]) {
        return refMatch[1];
      }
    } catch (e) {
      // ignore
    }
    const cfgId = DATA.articleCommentConfig && String(DATA.articleCommentConfig.articleId || '').trim();
    return cfgId || '';
  }

  function loadSavedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function persistState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          theme: state.theme,
          stage: IS_FINALE_PREVIEW ? saved.stage || 'voting' : state.stage,
          votesById: state.votesById,
          participantCount: state.participantCount,
          myReviewerNo: state.myReviewerNo,
          votedIds: state.votedIds
        })
      );
    } catch (e) {
      // ignore
    }
  }

  /* ==================== 懂球帝端内 JSBridge 自动登录与账号实时绑定 ==================== */
  const AUTOLOGIN_GUARD_KEY = 'dqd_mvp_2026_autologin_once';

  function hasNativeDqdContainer() {
    return Boolean(
      IS_IN_DQD_APP ||
        (window.DQDBridge && typeof window.DQDBridge.findNative === 'function' && window.DQDBridge.findNative()) ||
        window.WebViewJavascriptBridge ||
        window.$bridge
    );
  }

  // 仅当客户端 JSBridge 已在当前域名实际响应且明确返回未登录时为 true（避免非白名单外部域名跳转文章误弹登录死循环）
  function isConfirmedAppUnlogged() {
    return Boolean(
      window.__dqd_user_bridge_state &&
        window.__dqd_user_bridge_state.completedOnce &&
        !state.dqdUser.isLogged
    );
  }

  function getCurrentVoterKey() {
    if (state.dqdUser.uid) {
      return `dqd:${state.dqdUser.uid}`;
    }
    if (state.dqdUser.username) {
      return `dqd_name:${state.dqdUser.username}`;
    }
    if (state.dqdAuth.authorization) {
      return `dqd_auth:${state.dqdAuth.authorization.slice(0, 48)}`;
    }
    if (IS_IN_DQD_APP) {
      return `dqd_app:${PREVIEW_CLIENT_ID}`;
    }
    return `device:${PREVIEW_CLIENT_ID}`;
  }

  function buildWakeDqdAppUrl() {
    let target = buildCleanVotingShareUrl();
    try {
      const u = new URL(target);
      if (state.selectedCart.length > 0) {
        u.searchParams.set('picks', state.selectedCart.join(','));
      }
      target = u.toString();
    } catch (_) {}
    return `dongqiudi:///url/${encodeURIComponent(target)}`;
  }

  function triggerNativeDqdLogin(manual = false) {
    if (!hasNativeDqdContainer()) {
      if (manual) {
        openEnvInterceptModal('wechat');
      }
      return;
    }
    if (!manual) {
      try {
        if (sessionStorage.getItem(AUTOLOGIN_GUARD_KEY) === '1') return;
        sessionStorage.setItem(AUTOLOGIN_GUARD_KEY, '1');
      } catch (_) {}
    }
    showToast('正在唤起懂球帝账号登录…');
    setTimeout(() => {
      window.location.href = 'dongqiudi:///native/login';
    }, manual ? 120 : 280);
  }

  function applyNormalizedDqdUser(info) {
    if (!info || typeof info !== 'object') return;
    const uid = String(info.uid || '').trim();
    const username = String(info.username || '').trim();
    const avatar = String(info.avatar || '').trim();
    const auth = String(info.authorization || '').trim();
    const devUuid = String(info.uuid || '').trim();
    const isLogged = Boolean(info.isLogged || uid || username || auth);

    if (isLogged) {
      const prevKey = getCurrentVoterKey();
      state.dqdUser = { uid, username, avatar, isLogged: true };
      state.dqdAuth.inApp = true;
      state.dqdAuth.authorization = auth || (uid ? `uid:${uid}` : `user:${username}`);
      state.dqdAuth.uuid = devUuid;
      state.env = 'app_logged';
      renderHeaderAndBadges();
      if (getCurrentVoterKey() !== prevKey) {
        syncVoteStateFromServer();
      }
      return;
    }

    if (hasNativeDqdContainer()) {
      state.dqdUser = { uid: '', username: '', avatar: '', isLogged: false };
      state.dqdAuth.authorization = '';
      state.env = 'app_guest';
      renderHeaderAndBadges();
      // 用户点进 H5 若处于懂球帝端内未登录状态，自动唤起一次原生登录框完成账号绑定
      triggerNativeDqdLogin(false);
    }
  }

  function initDqdClientAuth() {
    window.addEventListener('dqd:user-info', (ev) => {
      applyNormalizedDqdUser((ev && ev.detail) || {});
    });

    if (window.__dqd_user) {
      applyNormalizedDqdUser(window.__dqd_user);
    } else if (
      window.__dqd_user_bridge_state &&
      window.__dqd_user_bridge_state.completedOnce &&
      hasNativeDqdContainer()
    ) {
      applyNormalizedDqdUser({ isLogged: false });
    } else if (!DEPLOY_CFG.requireDqdAppLogin) {
      // 端外真机多账号实测辅助：支持在链接后加 ?test_user=球迷A 模拟不同懂球帝绑定账号在同一台手机连续测试实时跳票
      try {
        const params = new URLSearchParams(window.location.search || '');
        const mockNick = (params.get('test_user') || '').trim();
        const mockUid = (params.get('test_uid') || '').trim();
        if (mockNick || mockUid) {
          applyNormalizedDqdUser({
            uid: mockUid,
            username: mockNick || `球迷${mockUid}`,
            isLogged: true
          });
        }
      } catch (_) {}
    }

    const requestRefresh = () => {
      if (typeof window.refreshDqdBridgeUser === 'function') {
        window.refreshDqdBridgeUser();
      }
    };

    if (hasNativeDqdContainer()) {
      requestRefresh();
      let tries = 0;
      const pollTimer = setInterval(() => {
        tries += 1;
        if (state.dqdUser.isLogged || tries > 13) {
          clearInterval(pollTimer);
          return;
        }
        requestRefresh();
      }, 450);
    }

    // 从端内原生登录页返回 H5 时自动重读 getUserInfo 并实时刷新已绑定账号
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && hasNativeDqdContainer() && !state.dqdUser.isLogged) {
        requestRefresh();
      }
    });
    window.addEventListener('pageshow', () => {
      if (hasNativeDqdContainer() && !state.dqdUser.isLogged) {
        requestRefresh();
      }
    });
    window.addEventListener('focus', () => {
      if (hasNativeDqdContainer() && !state.dqdUser.isLogged) {
        requestRefresh();
      }
    });
  }

  /* ==================== 云端轻量票库 / 本地票池读写同步 ==================== */
  function buildVoteApiHeaders() {
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Preview-Client-Id': PREVIEW_CLIENT_ID
    };
    if (state.dqdAuth.authorization) {
      headers['X-DQD-Authorization'] = state.dqdAuth.authorization;
    }
    if (state.dqdAuth.uuid) {
      headers['X-DQD-UUID'] = state.dqdAuth.uuid;
    }
    if (state.dqdUser.uid) {
      headers['X-DQD-UID'] = state.dqdUser.uid;
    }
    if (state.dqdUser.username) {
      headers['X-DQD-Username'] = encodeURIComponent(state.dqdUser.username);
    }
    return headers;
  }

  function buildCleanVotingShareUrl() {
    let shareUrl = window.location.href.split('#')[0];
    try {
      const u = new URL(window.location.href);
      u.pathname = u.pathname.replace(/\/(index|bottom-nav)\.html$/, '/mvp.html');
      ['finale', 'stage', 'settlement', 'winner', 'picks', '_cb'].forEach((k) => u.searchParams.delete(k));
      u.hash = '';
      shareUrl = u.toString();
    } catch (_) {}
    return shareUrl;
  }

  function applyDynamicConfigPayload(dcfg) {
    if (!dcfg || typeof dcfg !== 'object') return;
    state.dynamicConfig = { ...(state.dynamicConfig || {}), ...dcfg };

    // 1. 若 URL 参数未强制指定 article_id，则优先应用后台热配置的 articleId
    let hasQueryAid = false;
    try {
      const params = new URLSearchParams(window.location.search || '');
      hasQueryAid = Boolean(params.get('article_id') || params.get('articleId') || params.get('aid'));
    } catch (_) {}
    if (!hasQueryAid && typeof dcfg.articleId === 'string') {
      const nextAid = dcfg.articleId.trim();
      if (nextAid && nextAid !== state.articleId) {
        state.articleId = nextAid;
        fetchJumpArticleComments();
      }
    }

    // 2. 基于原始快照合并后台热编辑的球员年度数据与荣誉
    const overrides = dcfg.candidateOverrides && typeof dcfg.candidateOverrides === 'object' ? dcfg.candidateOverrides : {};
    DATA.candidates.forEach((cand, idx) => {
      const snap = BASE_CANDIDATES_SNAPSHOT[idx];
      if (!snap) return;
      cand.annualHonors = JSON.parse(JSON.stringify(snap.annualHonors));
      cand.annualSplit = JSON.parse(JSON.stringify(snap.annualSplit));
      const ov = overrides[cand.id];
      if (!ov || typeof ov !== 'object') return;
      if (ov.teamLabel) cand.annualHonors.teamLabel = String(ov.teamLabel);
      if (ov.teamTitle) cand.annualHonors.teamTitle = String(ov.teamTitle);
      if (Array.isArray(ov.team)) cand.annualHonors.team = ov.team.map(String);
      if (Array.isArray(ov.personal)) cand.annualHonors.personal = ov.personal.map(String);
      if (ov.clubStats && typeof ov.clubStats === 'object') {
        Object.keys(ov.clubStats).forEach((k) => {
          const n = Number(ov.clubStats[k]);
          if (Number.isFinite(n)) cand.annualSplit.club[k] = n;
        });
      }
      if (ov.ntStats && typeof ov.ntStats === 'object') {
        Object.keys(ov.ntStats).forEach((k) => {
          const n = Number(ov.ntStats[k]);
          if (Number.isFinite(n)) cand.annualSplit.nt[k] = n;
        });
      }
    });
  }

  function applyLocalAdminFallback() {
    try {
      const raw = localStorage.getItem(LOCAL_ADMIN_CFG_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      if (parsed.votesById && typeof parsed.votesById === 'object') {
        state.votesById = { ...state.votesById, ...parsed.votesById };
      }
      if (typeof parsed.participantCount === 'number') {
        state.participantCount = parsed.participantCount;
      }
      if (typeof parsed.votingClosed === 'boolean' && !IS_FINALE_PREVIEW) {
        state.stage = parsed.votingClosed ? 'finale' : 'voting';
      }
      if (parsed.dynamicConfig) {
        applyDynamicConfigPayload(parsed.dynamicConfig);
      }
    } catch (_) {}
  }

  let lastServerVoteSig = '';

  function applyServerVotePayload(data) {
    if (!data || typeof data !== 'object') return;
    const nextVotes =
      data.votesById && typeof data.votesById === 'object'
        ? { ...state.votesById, ...data.votesById }
        : state.votesById;
    const nextParticipants =
      typeof data.participantCount === 'number' ? data.participantCount : state.participantCount;
    const nextStage = IS_FINALE_PREVIEW
      ? 'finale'
      : typeof data.votingClosed === 'boolean'
      ? data.votingClosed
        ? 'finale'
        : 'voting'
      : state.stage;
    const nextVotedIds = Array.isArray(data.votedIds) ? data.votedIds : state.votedIds;
    const nextReviewerNo = 'myReviewerNo' in data ? data.myReviewerNo : state.myReviewerNo;

    const sig = JSON.stringify({
      v: nextVotes,
      p: nextParticipants,
      s: nextStage,
      vid: nextVotedIds,
      r: nextReviewerNo,
      cfg: data.dynamicConfig || null
    });
    if (sig === lastServerVoteSig) {
      return;
    }
    lastServerVoteSig = sig;

    state.votesById = nextVotes;
    state.participantCount = nextParticipants;
    state.stage = nextStage;
    if (data.dynamicConfig && typeof data.dynamicConfig === 'object') {
      applyDynamicConfigPayload(data.dynamicConfig);
    }
    if (Array.isArray(data.votedIds)) {
      state.votedIds = data.votedIds;
      state.selectedCart = state.selectedCart.filter((id) => !state.votedIds.includes(id));
    }
    if ('myReviewerNo' in data) {
      state.myReviewerNo = data.myReviewerNo;
    }
    persistState();
    renderAll();
    updateCountdown();
    if (state.stage === 'finale') {
      maybeAutoOpenFinaleOverlay();
      refreshOpenFinaleOverlayIfAny();
    }
  }

  async function syncVoteStateFromServer() {
    // 1. 优先直连免后端轻量云端票库 (Supabase PostgREST RPC)
    if (window.MVP_CLOUD && typeof window.MVP_CLOUD.isConfigured === 'function' && window.MVP_CLOUD.isConfigured()) {
      try {
        const cloudData = await window.MVP_CLOUD.fetchState(getCurrentVoterKey());
        if (cloudData) {
          applyServerVotePayload(cloudData);
          return;
        }
      } catch (_) {
        // 云端瞬时波动时优雅降级保留当前视图
      }
    }

    if (window.location.protocol === 'file:') {
      applyLocalAdminFallback();
      renderAll();
      updateCountdown();
      return;
    }
    try {
      const resp = await fetch(resolveApiUrl('/api/vote-state'), {
        method: 'GET',
        headers: buildVoteApiHeaders()
      });
      if (!resp.ok) {
        applyLocalAdminFallback();
        renderAll();
        updateCountdown();
        return;
      }
      const json = await resp.json();
      if (json && json.code === 0 && json.data) {
        applyServerVotePayload(json.data);
      }
    } catch (err) {
      // 若隧道刚发生轮换导致 GitHub Pages 静态缓存旧地址失联，自动从 GitHub API 秒拉最新隧道地址重连
      const prevBase = liveApiBase;
      const refreshedBase = await refreshLiveApiBaseFromRepo();
      if (refreshedBase && refreshedBase !== prevBase) {
        try {
          const retryResp = await fetch(resolveApiUrl('/api/vote-state'), {
            method: 'GET',
            headers: buildVoteApiHeaders()
          });
          if (retryResp.ok) {
            const retryJson = await retryResp.json();
            if (retryJson && retryJson.code === 0 && retryJson.data) {
              applyServerVotePayload(retryJson.data);
              return;
            }
          }
        } catch (_) {}
      }
      applyLocalAdminFallback();
      renderAll();
      updateCountdown();
    }
  }

  /* ==================== 跳转文章评论区抓取与实时飘屏解析 ==================== */
  function normalizeFetchedComments(payload) {
    if (!payload) return [];
    // 优先兼容 24 小时云函数 (article-comments) 已关联好昵称的 comments 数组
    if (Array.isArray(payload.comments)) {
      return payload.comments
        .filter((c) => c && typeof c.text === 'string' && c.text.trim() !== '')
        .map((c, idx) => ({
          id: String(c.id || `cloud_cmt_${idx}`),
          user: String(c.user || '').trim(),
          text: String(c.text).trim(),
          up: Math.max(0, Number(c.up || 0) || 0)
        }));
    }

    const root = payload.data != null ? payload.data : payload;
    let rawList = [];
    const userMap = new Map();

    if (Array.isArray(root)) {
      rawList = root;
    } else if (typeof root === 'object') {
      if (Array.isArray(root.user_list)) {
        root.user_list.forEach((u) => {
          const uid = String((u && u.id) || '').trim();
          const uname = String((u && (u.username || u.name)) || '').trim();
          if (uid && uname && uid !== '99999999') {
            userMap.set(uid, uname);
          }
        });
      }
      // 兼容 comment-list-getByArticleId (含热门评论 recommend_list + 最新评论 comment_list/list)
      const hotPart = Array.isArray(root.recommend_list)
        ? root.recommend_list
        : Array.isArray(root.hot_list)
        ? root.hot_list
        : [];
      const normalPart = Array.isArray(root.list)
        ? root.list
        : Array.isArray(root.comment_list)
        ? root.comment_list
        : Array.isArray(root.comments)
        ? root.comments
        : Array.isArray(root.data)
        ? root.data
        : [];
      rawList = [...hotPart, ...normalPart];
    }

    const seenIds = new Set();
    const cleaned = [];

    rawList.forEach((item, idx) => {
      if (!item) return;
      if (item.attributes != null && Number(item.attributes) !== 0) return;
      const text = String(item.content || item.text || '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) return;

      const id = String(item.id || `art_cmt_${idx}`);
      if (seenIds.has(id)) return;
      seenIds.add(id);

      const uid = String(item.user_id || '').trim();
      const user =
        (item.user && (item.user.username || item.user.name)) ||
        item.username ||
        item.user_name ||
        item.author ||
        userMap.get(uid) ||
        '';
      const up = Number(item.up || item.up_total || item.praise || item.likes || 0);

      cleaned.push({
        id,
        user: String(user).trim(),
        text: text.length > 56 ? text.slice(0, 56) + '…' : text,
        up: Number.isFinite(up) && up > 0 ? up : 0
      });
    });

    return cleaned;
  }

  let commentFetchInFlight = false;

  async function fetchJumpArticleComments() {
    if (commentFetchInFlight) return;
    const syncBadge = document.getElementById('danmakuSyncBadge');
    const supaUrl = String((DEPLOY_CFG && DEPLOY_CFG.supabaseUrl) || '').trim().replace(/\/+$/, '');
    const aid = String(state.articleId || '').trim();

    let url = '';
    if (supaUrl) {
      // 直连 24 小时云函数抓取懂球帝文章评论（若已配置 articleId 精准抓取；未填时亦自动探测头条跳转贴）
      const qs = aid
        ? `article_id=${encodeURIComponent(aid)}`
        : 'hint=dqd-mvp-2026';
      url = `${supaUrl}/functions/v1/article-comments?${qs}`;
    } else if (aid) {
      const endpoint = resolveApiUrl('/api/article-comments');
      const sep = endpoint.includes('?') ? '&' : '?';
      url = `${endpoint}${sep}article_id=${encodeURIComponent(aid)}`;
    } else {
      if (syncBadge) syncBadge.textContent = '同步主贴评论区';
      return;
    }

    commentFetchInFlight = true;
    try {
      const resp = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' }
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();

      // 若云函数自动识别到了刚发布的跳转文章 ID，自动回填绑定以打通【去评论上墙】
      if (!state.articleId && json && json.article_id && /^\d+$/.test(String(json.article_id))) {
        state.articleId = String(json.article_id);
      }

      const parsed = normalizeFetchedComments(json);
      const presetList = Array.isArray(DATA.initialDanmaku) ? DATA.initialDanmaku : [];

      if (parsed.length > 0) {
        // 一旦文章评论区有真实用户评论，立即将真实评论排在最前抓入飘屏，并保留原有热评垫底使三轨饱满不断流
        const realTextSet = new Set(parsed.map((c) => `${c.user}|${c.text}`));
        const keptPresets = presetList.filter((p) => !realTextSet.has(`${p.user}|${p.text}`));
        state.danmaku = [...parsed, ...keptPresets];
        state.danmakuLiveSynced = true;
        if (syncBadge) syncBadge.textContent = `实时同步 ${parsed.length} 条评论`;
        renderDanmaku();
      } else {
        // 评论区暂未产生新评论时保留默认飘屏
        state.danmaku = JSON.parse(JSON.stringify(presetList));
        if (syncBadge) {
          syncBadge.textContent = state.articleId ? '同步主贴评论区' : '同步主贴评论区';
        }
        renderDanmaku();
      }
    } catch (_) {
      // 网络瞬时波动时静默保持当前飘屏流畅滚动
    } finally {
      commentFetchInFlight = false;
    }
  }

  function handleJumpToArticleComments() {
    if (state.articleId) {
      if (IS_IN_DQD_APP) {
        window.location.href = `dongqiudi:///news/${state.articleId}`;
      } else {
        window.location.href = `https://n.dongqiudi.com/webapp/news.html/?articleId=${state.articleId}`;
      }
      return;
    }
    showToast('发布跳转文章后填入 article_id，点击即可拉起该文章原生评论区上墙');
  }

  /* ==================== 日/夜双模主题切换 ==================== */
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    const btnTheme = document.getElementById('btnToggleTheme');
    if (btnTheme) {
      btnTheme.textContent = state.theme === 'dark' ? '☀️ 日间' : '🌙 夜间';
    }
  }

  function hasVotedOnce() {
    return state.votedIds.length > 0;
  }

  function getRemainingQuota() {
    return hasVotedOnce() ? 0 : MAX_ACCOUNT_VOTES;
  }

  function recomputeStandings() {
    state.standings = FORMULA.evaluateStandings({
      candidates: DATA.candidates,
      votesById: state.votesById,
      competitionWeights: DATA.meta.competitionWeights
    });
  }

  function formatNumber(num) {
    return Math.round(num).toLocaleString('zh-CN');
  }

  function formatWanVotes(num) {
    if (num >= 10000) {
      return (num / 10000).toFixed(1) + '万票';
    }
    return formatNumber(num) + '票';
  }

  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast-msg';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 2100);
  }

  function getPosShortCn(pos) {
    if (pos === 'FW') return '前锋';
    if (pos === 'MF') return '中场';
    return '后卫';
  }

  function getClubTone(candidate) {
    if (candidate.id === 'bellingham') return '#E2B27A';
    if (candidate.id === 'messi') return '#F472B6';
    return candidate.kit.primary;
  }

  function getPlayerRawPhotoUrl(candidate) {
    if (DATA.playerPhotos && DATA.playerPhotos[candidate.id]) {
      return DATA.playerPhotos[candidate.id];
    }
    return candidate.photoUrl || '';
  }

  function getPlayerPhotoUrl(candidate, forCanvas) {
    const isLocal = (window.location.protocol === 'file:' || !window.location.hostname || /^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(window.location.hostname || ''));
    if ((!isLocal || (forCanvas && window.location.protocol === 'file:')) && window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS[`card:${candidate.id}`]) {
      return window.__MVP_FAST_IMGS[`card:${candidate.id}`];
    }
    return getPlayerRawPhotoUrl(candidate);
  }

  function getPlayerHdPhotoUrl(candidate) {
    if (DATA.playerHdPhotos && DATA.playerHdPhotos[candidate.id]) {
      return DATA.playerHdPhotos[candidate.id];
    }
    return getPlayerRawPhotoUrl(candidate);
  }

  function getPlayerHdFallbackPhotoUrl(candidate) {
    if (DATA.playerHdFallbackPhotos && DATA.playerHdFallbackPhotos[candidate.id]) {
      return DATA.playerHdFallbackPhotos[candidate.id];
    }
    return getPlayerRawPhotoUrl(candidate);
  }

  // 球星卡超清大图 (819×1024) 内存解码缓存池：点击瞬间 0ms 弹出已就绪大图（未就绪时 0ms 先显内存卡面并无缝升级超清）
  const hdCardReadyMap = new Map();
  const hdCardPromiseMap = new Map();

  function preloadPlayerHdCard(candidateId) {
    if (!candidateId) return Promise.resolve('');
    if (hdCardReadyMap.has(candidateId)) {
      return Promise.resolve(hdCardReadyMap.get(candidateId));
    }
    if (hdCardPromiseMap.has(candidateId)) {
      return hdCardPromiseMap.get(candidateId);
    }
    const cand = DATA.candidates.find((item) => item.id === candidateId);
    if (!cand) return Promise.resolve('');

    const isLocalHost = (window.location.protocol === 'file:' || !window.location.hostname || /^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(window.location.hostname || ''));
    const primaryUrl = isLocalHost ? getPlayerHdFallbackPhotoUrl(cand) : getPlayerHdPhotoUrl(cand);
    const backupUrl = getPlayerHdFallbackPhotoUrl(cand);
    const tryUrls = primaryUrl === backupUrl ? [primaryUrl] : [primaryUrl, backupUrl];

    const loadOne = (url) =>
      new Promise((resolve, reject) => {
        if (!url) {
          reject(new Error('empty'));
          return;
        }
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => {
          if (typeof img.decode === 'function') {
            img.decode().catch(() => {}).finally(() => resolve(url));
          } else {
            resolve(url);
          }
        };
        img.onerror = () => reject(new Error('load_err'));
        img.src = url;
      });

    const p = (async () => {
      for (const u of tryUrls) {
        try {
          const okUrl = await loadOne(u);
          if (okUrl) {
            hdCardReadyMap.set(candidateId, okUrl);
            return okUrl;
          }
        } catch (_) {}
      }
      return '';
    })().finally(() => {
      hdCardPromiseMap.delete(candidateId);
    });

    hdCardPromiseMap.set(candidateId, p);
    return p;
  }

  function scheduleIdleHdCardsPrewarm() {
    let started = false;
    const runQueue = async () => {
      if (started) return;
      started = true;
      const ids = DATA.candidates.map((c) => c.id);
      for (let i = 0; i < ids.length; i += 2) {
        if (document.hidden) {
          await new Promise((r) => setTimeout(r, 1200));
        }
        await Promise.all(ids.slice(i, i + 2).map((id) => preloadPlayerHdCard(id)));
      }
    };
    window.addEventListener(
      'mvp:fast-imgs',
      () => {
        setTimeout(runQueue, 1600);
      },
      { once: true }
    );
    setTimeout(runQueue, 3600);
  }

  // 懂球帝官方接口提取的俱乐部与国家队队徽解析渲染器
  function resolveTeamLogoEntry(rawName) {
    const key = String(rawName || '').trim();
    if (!key || !DATA.teamLogos) return null;
    const hit = DATA.teamLogos[key];
    if (!hit) return null;
    if (hit.aliasOf && DATA.teamLogos[hit.aliasOf]) {
      return DATA.teamLogos[hit.aliasOf];
    }
    return hit.fastKey || hit.cdnUrl || hit.src ? hit : null;
  }

  function getTeamLogoBestSrc(entry, forCanvas) {
    if (!entry) return '';
    const isLocal = (window.location.protocol === 'file:' || !window.location.hostname || /^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(window.location.hostname || ''));
    if ((!isLocal || forCanvas || window.location.protocol === 'file:') && entry.fastKey && window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS[entry.fastKey]) {
      return window.__MVP_FAST_IMGS[entry.fastKey];
    }
    if (entry.src) return entry.src;
    const isLocalHost = (window.location.protocol === 'file:' || !window.location.hostname || /^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(window.location.hostname || ''));
    return (isLocalHost && entry.localUrl) || entry.cdnUrl || entry.localUrl || '';
  }

  function renderTeamLogosHTML(labelText, variant = 'sm') {
    const raw = String(labelText || '').trim();
    if (!raw) return '';
    const isLocalHost = (window.location.protocol === 'file:' || !window.location.hostname || /^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(window.location.hostname || ''));
    const groups = raw
      .split(/\s*\/\s*/)
      .map((g) => g.trim())
      .filter(Boolean);

    const groupHTML = groups
      .map((grp) => {
        const names = grp
          .split(/\s*[、,，]\s*/)
          .map((n) => n.trim())
          .filter(Boolean);
        return names
          .map((nm) => {
            const entry = resolveTeamLogoEntry(nm);
            if (!entry) return `<span>${escapeHTML(nm)}</span>`;
            const kindCls = entry.kind === 'nation' ? 'is-nation' : 'is-club';
            const fastSrc =
              (entry.fastKey && window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS[entry.fastKey]) || entry.src || '';
            const fallbackUrl = (isLocalHost && entry.localUrl) || entry.cdnUrl || entry.localUrl || '';
            const activeSrc = fastSrc || (fastPackFailed ? fallbackUrl : TRANSPARENT_1PX);
            const fastAttr = entry.fastKey ? ` data-fast-key="${escapeHTML(entry.fastKey)}"` : '';
            const fbAttr = fallbackUrl ? ` data-fallback-src="${escapeHTML(fallbackUrl)}"` : '';
            return `<img src="${escapeHTML(activeSrc)}"${fastAttr}${fbAttr} alt="${escapeHTML(entry.name)}" title="${escapeHTML(entry.name)}" class="dp-team-crest ${kindCls}" decoding="async" />`;
          })
          .join('');
      })
      .join('<span class="dp-team-sep" aria-hidden="true">/</span>');

    return `<span class="dp-team-badges is-${escapeHTML(variant)}">${groupHTML}</span>`;
  }

  function isPosterPhotoUrl(url) {
    if (!url) return false;
    if (String(url).startsWith('data:image/')) return true;
    return /\.(jpe?g|webp)(\?.*)?$/i.test(url);
  }

  function renderPlayerBust(candidate, ctxTag = 'card') {
    const rawPhotoUrl = getPlayerRawPhotoUrl(candidate);
    if (rawPhotoUrl) {
      const isPoster = isPosterPhotoUrl(rawPhotoUrl);
      if (isPoster && (ctxTag === 'pod' || ctxTag === 'list')) {
        const rawCleanUrl =
          (DATA.playerCleanPhotos && DATA.playerCleanPhotos[candidate.id]) || rawPhotoUrl;
        const fastAva = window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS[`ava:${candidate.id}`];
        const avaSrc = fastAva || (fastPackFailed ? rawCleanUrl : TRANSPARENT_1PX);
        ensureRankAvatarsPackLoaded();
        return `<img src="${escapeHTML(avaSrc)}" data-fast-key="ava:${escapeHTML(candidate.id)}" data-fallback-src="${escapeHTML(rawCleanUrl)}" alt="${escapeHTML(candidate.name)}" class="pcard-real-img is-poster-art" style="object-position:center center;" decoding="async" />`;
      }
      const fastCard = window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS[`card:${candidate.id}`];
      const cardSrc = fastCard || (fastPackFailed ? rawPhotoUrl : TRANSPARENT_1PX);
      return `<img src="${escapeHTML(cardSrc)}" data-fast-key="card:${escapeHTML(candidate.id)}" data-fallback-src="${escapeHTML(rawPhotoUrl)}" alt="${escapeHTML(candidate.name)}" class="pcard-real-img ${isPoster ? 'is-poster-art' : ''}" decoding="async" />`;
    }

    const tone = getClubTone(candidate);
    const { kit, id } = candidate;
    const uid = `${id}_${ctxTag}_${Math.random().toString(36).slice(2, 6)}`;

    let stripes = '';
    if (kit.pattern === 'stripes') {
      stripes = `
        <rect x="36" y="76" width="11" height="90" fill="${kit.secondary}" opacity="0.78" />
        <rect x="59" y="76" width="11" height="90" fill="${kit.secondary}" opacity="0.78" />
        <rect x="82" y="76" width="11" height="90" fill="${kit.secondary}" opacity="0.78" />
      `;
    } else if (kit.pattern === 'hechter') {
      stripes = `
        <rect x="58" y="76" width="14" height="90" fill="${kit.secondary}" opacity="0.85" />
        <rect x="56" y="76" width="1.5" height="90" fill="#ffffff" opacity="0.6" />
        <rect x="72.5" y="76" width="1.5" height="90" fill="#ffffff" opacity="0.6" />
      `;
    } else if (kit.pattern === 'sleeves') {
      stripes = `
        <rect x="10" y="80" width="24" height="72" fill="#ffffff" opacity="0.82" />
        <rect x="96" y="80" width="26" height="72" fill="#ffffff" opacity="0.82" />
      `;
    }

    const bodyPath = 'M48 75 L65 84 L82 75 L112 88 C119 93 123 104 125 162 H15 C17 104 21 93 28 88 L48 75 Z';

    return `
      <svg class="pcard-bust-svg" viewBox="0 0 132 162" fill="none" aria-hidden="true">
        <defs>
          <clipPath id="tc_${uid}">
            <path d="${bodyPath}" />
          </clipPath>
          <linearGradient id="hg_${uid}" x1="65" y1="14" x2="65" y2="78" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#4A5662" />
            <stop offset="100%" stop-color="#262E35" />
          </linearGradient>
          <linearGradient id="jg_${uid}" x1="25" y1="74" x2="112" y2="162" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="${kit.primary}" stop-opacity="0.92" />
            <stop offset="100%" stop-color="#151A1E" stop-opacity="0.98" />
          </linearGradient>
          <linearGradient id="rl_${uid}" x1="18" y1="16" x2="64" y2="150" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#E2B27A" stop-opacity="0.85" />
            <stop offset="100%" stop-color="#E2B27A" stop-opacity="0.06" />
          </linearGradient>
          <linearGradient id="rr_${uid}" x1="118" y1="16" x2="72" y2="150" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="${tone}" stop-opacity="0.92" />
            <stop offset="100%" stop-color="#E5B869" stop-opacity="0.24" />
          </linearGradient>
        </defs>

        <path
          d="M65 16 C53 16 46 25 46 38 C46 47 49 54 53 59 L52 73 L65 80 L78 73 L77 59 C81 54 84 47 84 38 C84 25 77 16 65 16 Z"
          fill="url(#hg_${uid})"
        />
        <g clip-path="url(#tc_${uid})">
          <path d="${bodyPath}" fill="url(#jg_${uid})" />
          ${stripes}
          <path d="M48 75 L65 90 L82 75" stroke="rgba(255,255,255,0.45)" stroke-width="2" fill="none" />
        </g>
        <path
          d="M64 16 C53 16 46 25 46 38 C46 47 49 54 53 59 L51 75 L28 88 C21 93 17 103 15 156"
          stroke="url(#rl_${uid})"
          stroke-width="1.6"
          stroke-linecap="round"
        />
        <path
          d="M66 16 C77 16 84 25 84 38 C84 47 81 54 77 59 L79 75 L112 88 C119 93 123 103 125 156"
          stroke="url(#rr_${uid})"
          stroke-width="1.8"
          stroke-linecap="round"
        />
      </svg>
    `;
  }

  function getCleanPrimaryStat(c) {
    if (c.position === 'FW') {
      return `${c.seasonStats.apps}场 · ${c.seasonStats.goals}球 ${c.seasonStats.assists}助`;
    }
    if (c.position === 'MF') {
      if (c.seasonStats.goals >= 15 || c.seasonStats.assists >= 12) {
        return `${c.seasonStats.apps}场 · ${c.seasonStats.goals}球 ${c.seasonStats.assists}助`;
      }
      return `${c.seasonStats.apps}场 · ${c.seasonStats.extraLabel}${c.seasonStats.extraValue}`;
    }
    return `${c.seasonStats.apps}场 · ${c.seasonStats.extraLabel}${c.seasonStats.extraValue}`;
  }

  /* ==================== 双模块独立页面路由切换 (投票主场 / 四维总榜) ==================== */
  function switchPage(pageName, shouldScrollTop = true) {
    if (!validPages.includes(pageName)) pageName = 'vote';
    state.activePage = pageName;

    try {
      const searchStr = window.location.search || '';
      history.replaceState(null, '', searchStr + '#' + pageName);
    } catch (e) {
      // ignore
    }

    const switchLink = document.getElementById('linkSwitchLayout');
    if (switchLink) {
      const baseHref = switchLink.getAttribute('href').split('?')[0].split('#')[0];
      const searchStr = window.location.search || '';
      switchLink.setAttribute('href', `${baseHref}${searchStr}#${pageName}`);
    }

    document.getElementById('pageVote').classList.toggle('hidden', pageName !== 'vote');
    document.getElementById('pageRank').classList.toggle('hidden', pageName !== 'rank');
    if (pageName === 'rank') {
      renderLeaderboard();
    }

    document.querySelectorAll('#pageNavTabs [data-page]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.page === pageName);
    });

    const votingDock = document.getElementById('votingDock');
    if (votingDock) {
      votingDock.classList.toggle('hidden', pageName !== 'vote');
    }

    if (shouldScrollTop) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  /* ==================== 渲染：赛事顶栏与徽标 ==================== */
  function renderHeaderAndBadges() {
    const isFinale = state.stage === 'finale';

    const btnVoting = document.getElementById('btnStageVoting');
    const btnFinale = document.getElementById('btnStageFinale');
    if (btnVoting) btnVoting.classList.toggle('active', !isFinale);
    if (btnFinale) btnFinale.classList.toggle('active', isFinale);
    document.querySelectorAll('.env-seg .dp-seg-opt').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.env === state.env);
    });

    document.getElementById('statParticipants').textContent = formatNumber(state.participantCount);

    const userChip = document.getElementById('btnUserBindChip');
    if (userChip) {
      userChip.classList.remove('is-bound', 'is-unlogged');
      if (state.dqdUser.isLogged) {
        const displayLabel = state.dqdUser.username
          ? `@${state.dqdUser.username}`
          : `UID:${state.dqdUser.uid}`;
        userChip.textContent = `✓ 已绑定 ${displayLabel}`;
        userChip.classList.add('is-bound');
        userChip.classList.remove('hidden');
      } else if (isConfirmedAppUnlogged() || (!IS_PROD_VIEW && state.env === 'app_guest')) {
        userChip.textContent = '登录懂球帝账号 ›';
        userChip.classList.add('is-unlogged');
        userChip.classList.remove('hidden');
      } else if (DEPLOY_CFG.requireDqdAppLogin || (!IS_PROD_VIEW && state.env === 'wechat')) {
        userChip.textContent = '打开懂球帝APP投票 ›';
        userChip.classList.add('is-unlogged');
        userChip.classList.remove('hidden');
      } else {
        userChip.classList.add('hidden');
      }
    }

    const topShareText = document.getElementById('topShareText');
    if (topShareText) {
      topShareText.textContent = '分享';
    }

    const badgeEl = document.getElementById('navVoteBadge');
    if (badgeEl) {
      if (state.selectedCart.length > 0 && !isFinale) {
        badgeEl.textContent = String(state.selectedCart.length);
        badgeEl.classList.remove('hidden');
      } else {
        badgeEl.classList.add('hidden');
      }
    }

    if (state.leaderboardTab === 'editorial') {
      state.leaderboardTab = 'overall';
    }
  }

  /* ==================== 渲染：模块1【投票主场】 ==================== */
  function resolveHonorTrophyUrl(honorTitle) {
    if (!honorTitle || !DATA.trophyIcons) return '';
    return DATA.trophyIcons[honorTitle] || '';
  }

  function renderCandidateGrid() {
    document.querySelectorAll('#positionFilters .dp-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pos === state.posFilter);
    });

    const enrichedMap = {};
    state.standings.candidates.forEach((c) => {
      enrichedMap[c.id] = c;
    });

    const filtered = DATA.candidates
      .map((raw) => enrichedMap[raw.id])
      .filter((c) => {
        if (state.posFilter === 'FW') return c.position === 'FW';
        if (state.posFilter === 'MID_DEF') return c.position === 'MF' || c.position === 'DF';
        return true;
      });

    const isFinale = state.stage === 'finale';
    const gridEl = document.getElementById('candidateGrid');
    const gridKey = filtered.map((c) => c.id).join(',');

    function computeVoteBtnMeta(c) {
      const inCart = state.selectedCart.includes(c.id);
      const alreadyVoted = state.votedIds.includes(c.id);
      let btnCls = 'dp-vote-btn';
      let btnTxt = '+ 选TA';
      if (isFinale) {
        btnCls += ' closed';
        btnTxt = '已截止';
      } else if (alreadyVoted) {
        btnCls += ' voted';
        btnTxt = '✓ 已投';
      } else if (hasVotedOnce()) {
        btnCls += ' closed';
        btnTxt = '+ 选TA';
      } else if (inCart) {
        btnCls += ' picked';
        btnTxt = '✓ 已选';
      }
      return { inCart, alreadyVoted, btnCls, btnTxt };
    }

    // 若当前网格卡片结构已渲染，仅就地更新票数与按钮状态，绝不重建 DOM 或打断正在加载的 <img>！
    if (gridEl.dataset.gridKey === gridKey && gridEl.children.length === filtered.length) {
      filtered.forEach((c) => {
        const cardEl = gridEl.querySelector(`[data-card-id="${c.id}"]`);
        if (!cardEl) return;
        const { inCart, alreadyVoted, btnCls, btnTxt } = computeVoteBtnMeta(c);
        cardEl.classList.toggle('is-picked', inCart);
        cardEl.classList.toggle('is-voted-today', alreadyVoted);
        const numEl = cardEl.querySelector('.dp-vote-num');
        const nextNumStr = formatNumber(c.metrics.votes);
        if (numEl && numEl.textContent !== nextNumStr) {
          numEl.textContent = nextNumStr;
        }
        const btnEl = cardEl.querySelector('[data-vote-btn]');
        if (btnEl) {
          btnEl.setAttribute('aria-pressed', String(inCart || alreadyVoted));
          if (btnEl.className !== btnCls) btnEl.className = btnCls;
          if (btnEl.textContent !== btnTxt) btnEl.textContent = btnTxt;
        }
      });
      return;
    }

    gridEl.dataset.gridKey = gridKey;
    gridEl.innerHTML = filtered
      .map((c) => {
        const { inCart, alreadyVoted, btnCls, btnTxt } = computeVoteBtnMeta(c);
        const tone = getClubTone(c);
        const photoUrl = getPlayerPhotoUrl(c);
        const hasPoster = isPosterPhotoUrl(photoUrl);
        const isLongName = c.name.length >= 7;
        const [apps, performance] = getCleanPrimaryStat(c).split(' · ');

        return `
          <article
            class="dp-player-card ${inCart ? 'is-picked' : ''} ${alreadyVoted ? 'is-voted-today' : ''}"
            data-card-id="${c.id}"
            style="--club-aura:${tone}4D; --club-solid:${tone};"
          >
            <div class="dp-pcard-stage ${hasPoster ? 'has-poster-photo' : ''}">
              ${
                hasPoster
                  ? ''
                  : `<div class="dp-pcard-club-pill">
                      <i class="dp-club-dot"></i>
                      <span>${getPosShortCn(c.position)} ·</span>${renderTeamLogosHTML(c.club, 'sm')}
                    </div>
                    <span class="dp-pcard-num-bg din-num">${c.number}</span>`
              }
              <div class="dp-pcard-figure">
                ${renderPlayerBust(c, 'card')}
              </div>
            </div>

            <div class="dp-pcard-body">
              <div class="dp-pcard-title-row">
                <div class="dp-pcard-name-line">
                  <h3 class="dp-pcard-name ${isLongName ? 'is-long-name' : ''}">${escapeHTML(c.name)}</h3>
                </div>
                ${hasPoster ? `<span class="dp-pcard-subclub"><span>${getPosShortCn(c.position)}</span>${renderTeamLogosHTML(c.club, 'sm')}</span>` : ''}
              </div>
              <div class="dp-pcard-stat"><span>${escapeHTML(apps)}</span><span>${escapeHTML(performance)}</span></div>
              <div class="dp-pcard-scores" title="官方均分与 D 站球迷均分">
                <span class="dp-score-tag">官方 <b class="din-num">${c.metrics.officialWeighted.toFixed(2)}</b></span>
                <span class="dp-score-tag">球迷 <b class="din-num">${c.metrics.dqdTrimmed.toFixed(2)}</b></span>
              </div>
              <button type="button" class="dp-honor-btn" data-honor-btn="${c.id}">
                <span>全年数据及荣誉</span>
                <span class="dp-honor-arrow" aria-hidden="true">›</span>
              </button>
            </div>

            <div class="dp-pcard-foot">
              <div class="dp-vote-count">
                <div class="dp-vote-mainline">
                  <span class="dp-vote-num din-num">${formatNumber(c.metrics.votes)}</span>
                  <span class="dp-vote-unit">票</span>
                </div>
              </div>
              <button type="button" class="${btnCls}" data-vote-btn="${c.id}" aria-pressed="${inCart || alreadyVoted}">${btnTxt}</button>
            </div>
          </article>
        `;
      })
      .join('');
  }

  /* ==================== 渲染：模块2【四维总榜】(单行热评和四种榜单) ==================== */
  let lastRenderedDanmakuSig = '';

  function renderDanmaku() {
    const viewport = document.getElementById('danmakuViewport');
    if (!viewport) return;

    const sourceList =
      state.danmaku && state.danmaku.length > 0
        ? state.danmaku
        : [{ id: 'empty_1', user: '', text: '跳转文章评论区火热讨论中，快去留言为球星拉票！', up: 0 }];

    // 仅在抓到新评论或列表实际变化时更新飘屏 DOM，避免定时轮询打断正在平滑滚动的弹幕动画
    const dmSig = sourceList.map((d) => `${d.id}:${d.up}:${d.text}`).join('|');
    if (viewport.dataset.dmSig === dmSig && dmSig === lastRenderedDanmakuSig && viewport.children.length > 0) {
      return;
    }
    lastRenderedDanmakuSig = dmSig;
    viewport.dataset.dmSig = dmSig;

    // 两组相同内容首尾相接，保持每条评论的滚动速度接近一致。
    const comments = sourceList.map((dm) => {
      const user = dm.user ? `<span class="dm-user">@${escapeHTML(dm.user)}</span>` : '';
      const likes = dm.up > 0 ? `<span class="dm-up din-num">${formatNumber(dm.up)} 赞</span>` : '';
      return `<div class="dm-bubble">${user}<span>${escapeHTML(dm.text)}</span>${likes}</div>`;
    }).join('');
    const duration = sourceList.reduce((seconds, dm) =>
      seconds + Math.max(6, (String(dm.text).length + String(dm.user || '').length + 6) / 3), 0);
    viewport.innerHTML = `<div class="dm-track" style="--dm-dur:${duration}s">
      <div class="dm-set">${comments}</div><div class="dm-set" aria-hidden="true">${comments}</div>
    </div>`;
  }

  function getSortedByCurrentTab() {
    const list = [...state.standings.candidates];
    const tab = state.leaderboardTab;
    if (tab === 'fan') return list.sort((a, b) => b.sharesPct.fan - a.sharesPct.fan);
    if (tab === 'official') return list.sort((a, b) => b.sharesPct.official - a.sharesPct.official);
    if (tab === 'dqd') return list.sort((a, b) => b.sharesPct.dqd - a.sharesPct.dqd);
    return list;
  }

  function formatTabShare(item) {
    const tab = state.leaderboardTab;
    if (tab === 'fan') return item.sharesPct.fan.toFixed(2) + '%';
    if (tab === 'official') return item.sharesPct.official.toFixed(2) + '%';
    if (tab === 'dqd') return item.sharesPct.dqd.toFixed(2) + '%';
    return item.activeDisplayScore.toFixed(2) + '%';
  }

  function formatTabSubMeta(item) {
    const tab = state.leaderboardTab;
    if (tab === 'fan') return formatWanVotes(item.equivalentVotes.fan);
    if (tab === 'official') return `均分${item.metrics.officialWeighted.toFixed(2)} 折${formatWanVotes(item.equivalentVotes.official)}`;
    if (tab === 'dqd') return `均分${item.metrics.dqdTrimmed.toFixed(2)} 折${formatWanVotes(item.equivalentVotes.dqd)}`;
    return `折算 ${formatWanVotes(item.equivalentVotes.activeTotal)}`;
  }

  function renderDeltaHTML() {
    return '';
  }

  function renderTrackHTML(item, maxLeaderValue) {
    const tab = state.leaderboardTab;
    const safeMax = Math.max(maxLeaderValue || 1, 0.01);

    if (tab === 'fan') {
      const pct = Math.min(100, (item.sharesPct.fan / safeMax) * 100);
      return `<div class="dp-st-track"><div class="dp-st-seg fan" style="width:${pct.toFixed(1)}%"></div></div>`;
    }
    if (tab === 'official') {
      const pct = Math.min(100, (item.sharesPct.official / safeMax) * 100);
      return `<div class="dp-st-track"><div class="dp-st-seg off" style="width:${pct.toFixed(1)}%"></div></div>`;
    }
    if (tab === 'dqd') {
      const pct = Math.min(100, (item.sharesPct.dqd / safeMax) * 100);
      return `<div class="dp-st-track"><div class="dp-st-seg dqd" style="width:${pct.toFixed(1)}%"></div></div>`;
    }

    const scale = 100 / safeMax;
    const w1 = item.contributions.fanVote * scale;
    const w2 = item.contributions.officialRating * scale;
    const w3 = item.contributions.dqdRating * scale;
    return `
      <div class="dp-st-track">
        <div class="dp-st-seg fan" style="width:${w1.toFixed(2)}%"></div>
        <div class="dp-st-seg off" style="width:${w2.toFixed(2)}%"></div>
        <div class="dp-st-seg dqd" style="width:${w3.toFixed(2)}%"></div>
      </div>
    `;
  }

  function getTabLeaderMax(sorted) {
    if (!sorted.length) return 1;
    const top = sorted[0];
    const tab = state.leaderboardTab;
    if (tab === 'fan') return top.sharesPct.fan;
    if (tab === 'official') return top.sharesPct.official;
    if (tab === 'dqd') return top.sharesPct.dqd;
    return top.activeDisplayScore;
  }

  /* ==================== 年度官方多维数据模型（按位置定制 7维/9维 + 俱乐部与国家队完全分开） ==================== */
  function getPositionDimensions(candidate) {
    if (candidate.position === 'FW') {
      return [
        { key: 'apps', label: '出场数', short: '出场数', decimals: 0, suffix: '', min: 0, clubCap: 50, ntCap: 18 },
        { key: 'starts', label: '首发数', short: '首发数', decimals: 0, suffix: '', min: 0, clubCap: 48, ntCap: 16 },
        { key: 'goals', label: '进球', short: '进球', decimals: 0, suffix: '', min: 0, clubCap: 42, ntCap: 15 },
        { key: 'assists', label: '助攻', short: '助攻', decimals: 0, suffix: '', min: 0, clubCap: 25, ntCap: 10 },
        { key: 'keyPasses', label: '关键传球', short: '关键传球', decimals: 0, suffix: '', min: 0, clubCap: 155, ntCap: 38 },
        { key: 'xg', label: '预期进球', short: '预期进球', decimals: 2, suffix: '', min: 0, clubCap: 31, ntCap: 11 },
        { key: 'dribblesWon', label: '成功过人', short: '成功过人', decimals: 0, suffix: '', min: 0, clubCap: 205, ntCap: 40 }
      ];
    }
    if (candidate.position === 'MF') {
      return [
        { key: 'apps', label: '出场数', short: '出场数', decimals: 0, suffix: '', min: 0, clubCap: 50, ntCap: 18 },
        { key: 'starts', label: '首发数', short: '首发数', decimals: 0, suffix: '', min: 0, clubCap: 48, ntCap: 16 },
        { key: 'goals', label: '进球', short: '进球', decimals: 0, suffix: '', min: 0, clubCap: 14, ntCap: 9 },
        { key: 'assists', label: '助攻', short: '助攻', decimals: 0, suffix: '', min: 0, clubCap: 14, ntCap: 8 },
        { key: 'keyPasses', label: '关键传球', short: '关键传球', decimals: 0, suffix: '', min: 0, clubCap: 90, ntCap: 30 },
        { key: 'passAccuracy', label: '传球成功率', short: '传球成功率', decimals: 1, suffix: '%', min: 72, clubCap: 95, ntCap: 95 },
        { key: 'tacklesPerGame', label: '场均抢断', short: '场均抢断', decimals: 2, suffix: '', min: 0.4, clubCap: 2.5, ntCap: 2.5 }
      ];
    }
    // DF 后卫 9 维
    return [
      { key: 'apps', label: '出场数', short: '出场数', decimals: 0, suffix: '', min: 0, clubCap: 50, ntCap: 18 },
      { key: 'starts', label: '首发数', short: '首发数', decimals: 0, suffix: '', min: 0, clubCap: 48, ntCap: 16 },
      { key: 'goals', label: '进球', short: '进球', decimals: 0, suffix: '', min: 0, clubCap: 8, ntCap: 3 },
      { key: 'assists', label: '助攻', short: '助攻', decimals: 0, suffix: '', min: 0, clubCap: 5, ntCap: 3 },
      { key: 'passAccuracy', label: '传球成功率', short: '传球成功率', decimals: 1, suffix: '%', min: 75, clubCap: 95, ntCap: 95 },
      { key: 'tacklesPerGame', label: '场均抢断', short: '场均抢断', decimals: 2, suffix: '', min: 0.4, clubCap: 2.7, ntCap: 2.7 },
      { key: 'interceptionsPerGame', label: '场均拦截', short: '场均拦截', decimals: 2, suffix: '', min: 0.3, clubCap: 2.2, ntCap: 2.2 },
      { key: 'clearancesPerGame', label: '场均解围', short: '场均解围', decimals: 2, suffix: '', min: 0.5, clubCap: 3.4, ntCap: 3.4 },
      { key: 'aerialsPerGame', label: '场均争顶', short: '场均争顶', decimals: 2, suffix: '', min: 0.3, clubCap: 2.3, ntCap: 2.3 }
    ];
  }

  function formatMetricVal(val, dim) {
    const num = Number(val || 0);
    return num.toFixed(dim.decimals) + (dim.suffix || '');
  }

  function normalizeDimRatio(val, minVal, capVal) {
    const num = Number(val || 0);
    const span = Math.max(0.0001, capVal - minVal);
    const raw = (num - minVal) / span;
    return Math.max(0.20, Math.min(1.0, 0.20 + 0.80 * Math.max(0, Math.min(1, raw))));
  }

  function buildSingleScopeRadarSVG(candidate, scopeKey) {
    const dims = getPositionDimensions(candidate);
    const split = candidate.annualSplit || { club: {}, nt: {} };
    const isNt = scopeKey === 'nt';
    const dataObj = (isNt ? split.nt : split.club) || {};
    const strokeColor = isNt ? '#4AB3FF' : 'var(--dp-color1)';
    const fillColor = isNt ? 'rgba(74, 179, 255, 0.20)' : 'rgba(var(--dp-gold-rgb), 0.20)';

    const N = dims.length;
    const cx = 175;
    const cy = 134;
    const maxR = 82;
    const labelR = 96;
    const angles = dims.map((_, i) => -Math.PI / 2 + (2 * Math.PI * i) / N);

    const ringPolygon = (ratio) =>
      angles
        .map((a) => `${(cx + maxR * ratio * Math.cos(a)).toFixed(1)},${(cy + maxR * ratio * Math.sin(a)).toFixed(1)}`)
        .join(' ');

    const ringsSVG = [0.25, 0.50, 0.75, 1.0]
      .map((r) => `<polygon points="${ringPolygon(r)}" fill="none" stroke="var(--dp-radar-grid)" stroke-width="1" />`)
      .join('');

    const axesSVG = angles
      .map(
        (a) =>
          `<line x1="${cx}" y1="${cy}" x2="${(cx + maxR * Math.cos(a)).toFixed(1)}" y2="${(cy + maxR * Math.sin(a)).toFixed(1)}" stroke="var(--dp-radar-grid)" stroke-width="1" />`
      )
      .join('');

    const coords = dims.map((d, i) => {
      const cap = isNt ? d.ntCap : d.clubCap;
      const ratio = normalizeDimRatio(dataObj[d.key], d.min, cap);
      return [cx + maxR * ratio * Math.cos(angles[i]), cy + maxR * ratio * Math.sin(angles[i])];
    });

    const ptsStr = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const dotsSVG = coords
      .map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.8" fill="${strokeColor}" />`)
      .join('');

    const labelsSVG = dims
      .map((d, i) => {
        const a = angles[i];
        const cosA = Math.cos(a);
        const sinA = Math.sin(a);
        const lx = cx + labelR * cosA;
        let ly = cy + labelR * sinA - 2;
        let anchor = 'middle';
        if (cosA > 0.24) anchor = 'start';
        else if (cosA < -0.24) anchor = 'end';

        if (sinA < -0.85) ly -= 7;
        else if (sinA > 0.82) ly += 5;

        const valStr = formatMetricVal(dataObj[d.key], d);
        return `
          <text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" font-size="13" fill="var(--dp-color2)" font-weight="600">
            <tspan x="${lx.toFixed(1)}" dy="0">${escapeHTML(d.short)}</tspan>
            <tspan x="${lx.toFixed(1)}" dy="15" font-family="D-DIN Exp, sans-serif" font-size="13" fill="${strokeColor}" font-weight="700">${escapeHTML(valStr)}</tspan>
          </text>
        `;
      })
      .join('');

    const scopeCn = isNt ? '国家队' : '俱乐部';
    return `
      <svg class="dp-hm-radar-svg" viewBox="0 0 350 269" aria-label="${escapeHTML(candidate.name)}2026${scopeCn}多维数据图">
        ${ringsSVG}
        ${axesSVG}
        <polygon points="${ptsStr}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="2.2" />
        ${dotsSVG}
        ${labelsSVG}
      </svg>
    `;
  }

  function renderSingleScopeStatsHTML(candidate, scopeKey) {
    const dims = getPositionDimensions(candidate);
    const split = candidate.annualSplit || { club: {}, nt: {} };
    const isNt = scopeKey === 'nt';
    const dataObj = (isNt ? split.nt : split.club) || {};
    const ah = candidate.annualHonors || {};
    const clubTeamLabel = ((ah.teamLabel || '').split('/')[0] || '').trim() || candidate.club;
    const teamName = isNt ? candidate.nation : clubTeamLabel;
    const periodLabel = isNt ? '2026国家队赛事独立统计' : '2026俱乐部赛事独立统计';
    const isSevenDims = dims.length === 7;

    const cellsHTML = dims
      .map((d, idx) => {
        const valStr = formatMetricVal(dataObj[d.key], d);
        const spanCls = isSevenDims && idx < 4 ? 'span-3' : 'span-4';
        return `
          <div class="dp-hm-stat-cell ${spanCls}">
            <strong class="dp-hm-stat-val din-num">${escapeHTML(valStr)}</strong>
            <span class="dp-hm-stat-lbl">${escapeHTML(d.label)}</span>
          </div>
        `;
      })
      .join('');

    return `
      <div class="dp-hm-scope-meta">
        <span class="dp-hm-team-pill ${isNt ? 'nt' : 'club'}" aria-label="${escapeHTML(teamName)}">
          ${renderTeamLogosHTML(teamName, 'pill')}
        </span>
        <span class="dp-hm-period">${periodLabel}</span>
      </div>

      <div class="dp-hm-radar-box">
        ${buildSingleScopeRadarSVG(candidate, scopeKey)}
      </div>

      <div class="dp-hm-stat-grid ${isNt ? 'is-nt' : 'is-club'}">
        ${cellsHTML}
      </div>
    `;
  }

  function renderLeaderboard() {
    document.querySelectorAll('#leaderboardTabs .dp-seg-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.leaderboardTab);
    });

    const sorted = getSortedByCurrentTab();
    const maxLeaderVal = getTabLeaderMax(sorted);
    const podiumEl = document.getElementById('podiumContainer');
    const listEl = document.getElementById('rankListContainer');
    const legendEl = document.getElementById('stackedLegend');

    legendEl.classList.toggle('hidden', state.leaderboardTab !== 'overall');

    const lbSig = `${state.leaderboardTab}|${state.stage}|${state.votedIds.join(',')}|${sorted
      .map((i) => `${i.id}:${i.metrics.votes}:${i.activeDisplayScore.toFixed(3)}`)
      .join('|')}`;
    if (podiumEl.dataset.lbSig === lbSig) {
      return;
    }
    podiumEl.dataset.lbSig = lbSig;

    const podiumOrder = [
      { item: sorted[1], place: 2, badge: 'NO.2' },
      { item: sorted[0], place: 1, badge: state.stage === 'finale' && state.leaderboardTab === 'overall' ? '👑 MVP' : 'NO.1' },
      { item: sorted[2], place: 3, badge: 'NO.3' }
    ];

    podiumEl.innerHTML = podiumOrder
      .map(({ item, place, badge }) => {
        const tone = getClubTone(item);
        const isVoted = state.votedIds.includes(item.id);
        return `
          <div class="dp-pod-card place-${place}" style="--club-aura:${tone}66;">
            <div class="dp-pod-top-badges">
              <span class="dp-pod-badge">${badge}</span>
              ${isVoted ? '<em class="dp-voted-mini">✓已投</em>' : ''}
            </div>
            <button type="button" class="dp-ava-cmp-btn is-pod" data-compare-ava="${item.id}" title="点击头像进行1v1数据PK" aria-label="点击头像进行1v1数据PK：${escapeHTML(item.name)}">
              <div class="dp-pod-ava">${renderPlayerBust(item, 'pod')}</div>
            </button>
            <div class="dp-pod-name">${escapeHTML(item.name)}</div>
            <div class="dp-pod-score din-num">${formatTabShare(item)}</div>
            <div class="dp-pod-sub din-num">${escapeHTML(formatTabSubMeta(item))}</div>
          </div>
        `;
      })
      .join('');

    listEl.innerHTML = sorted
      .slice(3)
      .map((item, idx) => {
        const rankStr = String(idx + 4).padStart(2, '0');
        const tone = getClubTone(item);
        const isVoted = state.votedIds.includes(item.id);
        return `
          <div class="dp-st-item">
            <div class="dp-st-row" style="--club-aura:${tone}66;">
              <div class="dp-st-row-main">
                <div class="dp-st-rank din-num">${rankStr}</div>
                <button type="button" class="dp-ava-cmp-btn is-list" data-compare-ava="${item.id}" title="点击头像进行1v1数据PK" aria-label="点击头像进行1v1数据PK：${escapeHTML(item.name)}">
                  <div class="dp-st-ava">${renderPlayerBust(item, 'list')}</div>
                </button>
                <div class="dp-st-mid">
                  <div class="dp-st-top">
                    <div class="dp-st-who-col">
                      <div class="dp-st-who">
                        <span class="dp-st-name">${escapeHTML(item.name)}</span>
                        ${isVoted ? '<em class="dp-voted-mini">✓已投</em>' : ''}
                        <span class="dp-st-club">${renderTeamLogosHTML(item.club, 'sm')}</span>
                        ${renderDeltaHTML(item)}
                      </div>
                    </div>
                    <div class="dp-st-pts-wrap">
                      <span class="dp-st-pts din-num">${formatTabShare(item)}</span>
                      <span class="dp-st-sub din-num">${escapeHTML(formatTabSubMeta(item))}</span>
                    </div>
                  </div>
                  ${renderTrackHTML(item, maxLeaderVal)}
                </div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  /* ==================== 渲染：选票提交底栏 (每账号固定 3 个选票槽位) ==================== */
  function renderFloatingDock() {
    const slotsEl = document.getElementById('dockSlots');
    const submitBtn = document.getElementById('btnSubmitBallot');
    const mainTxt = document.getElementById('submitMainText');

    const mapById = {};
    state.standings.candidates.forEach((c) => {
      mapById[c.id] = c;
    });

    const votedOnce = hasVotedOnce();
    const isFinale = state.stage === 'finale';
    const picks = votedOnce ? state.votedIds : state.selectedCart;
    const note = document.getElementById('dockNote');
    if (note) note.textContent = isFinale ? '投票已截止' : votedOnce
      ? `已投给 ${picks.length} 名球员`
      : `可选 1–${MAX_ACCOUNT_VOTES} 人 · 每个账号限投一次`;
    const slotKey = [votedOnce, isFinale, ...picks].join(',');
    if (slotKey !== slotsEl.dataset.slotKey) {
      slotsEl.dataset.slotKey = slotKey;
      slotsEl.innerHTML = Array.from({length: MAX_ACCOUNT_VOTES}, (_, i) => {
        const player = mapById[picks[i]];
        if (!player) {
          return votedOnce || isFinale ? '' : '<span class="dp-slot empty" aria-hidden="true"></span>';
        }
        const name = escapeHTML(player.name);
        const avatar = `<span class="dp-slot-avatar">${renderPlayerBust(player, 'list')}</span>`;
        if (votedOnce || isFinale) {
          return `<span class="dp-slot voted" title="${name}">${avatar}</span>`;
        }
        return `<button type="button" class="dp-slot filled" data-remove-id="${player.id}" aria-label="移除${name}" title="移除${name}">
          ${avatar}<span class="dp-slot-rm" aria-hidden="true">×</span>
        </button>`;
      }).join('');
    }

    submitBtn.classList.remove('poster-mode');

    if (isFinale) {
      submitBtn.disabled = false;
      submitBtn.classList.add('poster-mode');
      mainTxt.textContent = '查看最佳球员结算';
      return;
    }

    if (votedOnce) {
      submitBtn.disabled = false;
      submitBtn.classList.add('poster-mode');
      mainTxt.textContent = '已投票 · 查看海报';
      return;
    }

    if (state.selectedCart.length > 0) {
      submitBtn.disabled = false;
      mainTxt.textContent = `确认投票 · ${state.selectedCart.length} 人`;
    } else {
      submitBtn.disabled = true;
      mainTxt.textContent = '请选择球员';
    }
  }

  function renderAll() {
    applyTheme();
    recomputeStandings();
    renderHeaderAndBadges();
    renderFinaleReopenBanner();
    renderCandidateGrid();
    renderDanmaku();
    if (state.activePage === 'rank') {
      renderLeaderboard();
    }
    renderFloatingDock();
    switchPage(state.activePage, false);
    refreshOpenFinaleOverlayIfAny();
  }

  /* ==================== 投票与分享动作 ==================== */
  function togglePickCandidate(candidateId) {
    if (state.stage === 'finale') {
      showToast('投票已截止，请前往【实时榜单】查看最终排名');
      return;
    }

    if (hasVotedOnce()) {
      showToast('每个懂球帝账号限投一次，你已完成投票');
      return;
    }

    const idx = state.selectedCart.indexOf(candidateId);
    if (idx !== -1) {
      state.selectedCart.splice(idx, 1);
      renderHeaderAndBadges();
      renderCandidateGrid();
      renderFloatingDock();
      return;
    }

    if (state.selectedCart.length >= MAX_ACCOUNT_VOTES) {
      showToast('每次最多投给三名球员');
      return;
    }

    state.selectedCart.push(candidateId);
    renderHeaderAndBadges();
    renderCandidateGrid();
    renderFloatingDock();
  }

  function openDefaultPoster() {
    openPosterModal([], 'invite');
  }

  function handleBallotSubmitClick() {
    if (state.stage === 'finale') {
      openFinaleSettlementOverlay();
      return;
    }
    if (hasVotedOnce()) {
      openPosterModal([], 'invite');
      return;
    }
    if (state.selectedCart.length === 0) return;

    // 1. 真实懂球帝客户端内且 JSBridge 明确确认未登录时，唤起客户端原生登录协议完成绑定
    if (isConfirmedAppUnlogged() && !state.dqdAuth.authorization) {
      triggerNativeDqdLogin(true);
      return;
    }

    // 2. 若开启了正式上线强校验 (requireDqdAppLogin: true)，端外浏览器引导一键唤起懂球帝 APP 并保留已选球员
    if (DEPLOY_CFG.requireDqdAppLogin && !state.dqdUser.isLogged && !hasNativeDqdContainer()) {
      openEnvInterceptModal('wechat');
      return;
    }

    if (!IS_PROD_VIEW && state.env === 'wechat') {
      openEnvInterceptModal('wechat');
      return;
    }
    if (!IS_PROD_VIEW && state.env === 'app_guest' && !state.dqdUser.isLogged) {
      openEnvInterceptModal('app_guest');
      return;
    }

    commitBallotSubmission();
  }

  async function commitBallotSubmission() {
    const submittedIds = [...state.selectedCart];
    if (!submittedIds.length) return;

    const submitBtn = document.getElementById('btnSubmitBallot');
    if (submitBtn) submitBtn.disabled = true;

    // 1. 优先写入免费云端轻量票库 (Supabase PostgREST 实名绑定直写，免公司后端)
    if (window.MVP_CLOUD && typeof window.MVP_CLOUD.isConfigured === 'function' && window.MVP_CLOUD.isConfigured()) {
      try {
        const res = await window.MVP_CLOUD.submitBallot({
          voterKey: getCurrentVoterKey(),
          dqdUid: state.dqdUser.uid,
          dqdUsername: state.dqdUser.username,
          picks: submittedIds,
          deviceId: PREVIEW_CLIENT_ID
        });
        if (res && res.ok) {
          state.selectedCart = [];
          if (res.data) {
            applyServerVotePayload(res.data);
          } else {
            submittedIds.forEach((id) => {
              state.votesById[id] = (state.votesById[id] || 0) + 1;
              if (!state.votedIds.includes(id)) state.votedIds.push(id);
            });
            if (!state.myReviewerNo) {
              state.participantCount += 1;
              state.myReviewerNo = state.participantCount;
            }
            persistState();
            renderAll();
          }
          const whoTag = state.dqdUser.username ? `（@${state.dqdUser.username}）` : '';
          showToast(`投票成功${whoTag}，选票已实时计入票库！`);
          openPosterModal(state.votedIds.length ? state.votedIds : submittedIds, 'ballot');
          return;
        }
        if (res && res.duplicate) {
          state.selectedCart = [];
          if (res.data) {
            applyServerVotePayload(res.data);
          }
          if (submitBtn) submitBtn.disabled = false;
          showToast(res.message || '每个懂球帝账号限投一次，你的账号已完成投票');
          return;
        }
        if (res && !res.notConfigured) {
          if (submitBtn) submitBtn.disabled = false;
          showToast(res.message || '云端选票提交异常，请稍后重试');
          syncVoteStateFromServer();
          return;
        }
      } catch (err) {
        if (submitBtn) submitBtn.disabled = false;
        showToast('网络连接波动，请稍后重试提交');
        return;
      }
    }

    // 2. 本地 Python server.py 预览接口兜底（支持隧道轮换 0 延迟自动纠偏重试）
    if (window.location.protocol !== 'file:') {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const resp = await fetch(resolveApiUrl('/api/vote'), {
            method: 'POST',
            headers: buildVoteApiHeaders(),
            body: JSON.stringify({
              candidate_ids: submittedIds,
              dqd_uid: state.dqdUser.uid,
              dqd_username: state.dqdUser.username
            })
          });
          const json = await resp.json().catch(() => null);
          if (resp.ok && json && json.code === 0 && json.data) {
            state.selectedCart = [];
            applyServerVotePayload(json.data);
            showToast(`投票成功，已写入实时票池（+${submittedIds.length}票）`);
            openPosterModal(state.votedIds.length ? state.votedIds : submittedIds, 'ballot');
            return;
          }
          if (json && json.message) {
            if (submitBtn) submitBtn.disabled = false;
            showToast(json.message);
            syncVoteStateFromServer();
            return;
          }
          break;
        } catch (err) {
          if (attempt === 0) {
            await refreshLiveApiBaseFromRepo(true);
          }
        }
      }
    }

    submittedIds.forEach((id) => {
      state.votesById[id] = (state.votesById[id] || 0) + 1;
      if (!state.votedIds.includes(id)) state.votedIds.push(id);
    });

    if (!state.myReviewerNo) {
      state.participantCount += 1;
      state.myReviewerNo = state.participantCount;
    }

    state.selectedCart = [];
    persistState();
    renderAll();

    showToast(`投票成功，已为 ${submittedIds.length} 位球星计入实时选票`);
    openPosterModal(state.votedIds, 'ballot');
  }

  /* ==================== 规范弹窗模块 (规则 / 四维投票比例雷达卡 / 实名选票 / 海报) ==================== */
  const modalBackdrop = document.getElementById('modalBackdrop');
  const modalSheet = document.getElementById('modalSheet');
  const modalBody = document.getElementById('modalBody');

  function openModal(html, opts = {}) {
    modalBody.onclick = null;
    if (modalSheet) {
      modalSheet.classList.toggle('is-pure-image', Boolean(opts && opts.pureImage));
    }
    modalBody.innerHTML = html;
    modalBackdrop.classList.remove('hidden');
    modalSheet.scrollTop = 0;
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    modalBackdrop.classList.add('hidden');
    if (modalSheet) {
      modalSheet.classList.remove('is-pure-image', 'is-compare');
    }
    modalBody.onclick = null;
    modalBody.innerHTML = '';
    const finEl = document.getElementById('finaleOverlay');
    document.body.style.overflow = finEl && !finEl.classList.contains('hidden') ? 'hidden' : '';
  }

  function openPlayerHonorsModal(candidateId) {
    const c =
      state.standings.candidates.find((item) => item.id === candidateId) ||
      DATA.candidates.find((item) => item.id === candidateId);
    if (!c || !c.annualHonors) return;

    const ah = c.annualHonors;
    const tone = getClubTone(c);
    const isChampItem = (title) => title.includes('冠军') && !title.includes('亚军');

    // 确保集体荣誉中所有冠军项一律排在最前（保持原有相对顺序）
    const sortedTeam = [
      ...(ah.team || []).filter((item) => isChampItem(item)),
      ...(ah.team || []).filter((item) => !isChampItem(item))
    ];

    const renderHonorRows = (items, sectionType) =>
      (items || [])
        .map((item) => {
          const trophyUrl = resolveHonorTrophyUrl(item);
          const isChamp = sectionType === 'team' && isChampItem(item);
          const rowCls = isChamp ? 'is-champ' : sectionType === 'personal' ? 'is-personal' : '';
          const trophySlotHTML = trophyUrl
            ? `<span class="dp-hm-trophy-slot has-trophy"><img src="${escapeHTML(trophyUrl)}" alt="${escapeHTML(item)}" class="dp-hm-trophy-img" /></span>`
            : '';
          return `
            <div class="dp-hm-row ${rowCls}">
              <span class="dp-hm-label">${escapeHTML(item)}</span>
              ${trophySlotHTML}
            </div>
          `;
        })
        .join('');

    openModal(`
      <div class="dp-honors-modal-head" style="--club-aura:${tone}66;">
        <div class="dp-hm-ava">${renderPlayerBust(c, 'pod')}</div>
        <div class="dp-hm-who">
          <div class="dp-hm-title">
            <span>${escapeHTML(c.name)}</span>
            <span class="dp-hm-num din-num">#${c.number}</span>
          </div>
          <div class="dp-hm-sub"><span>${getPosShortCn(c.position)} ·</span>${renderTeamLogosHTML(ah.teamLabel, 'md')}</div>
        </div>
      </div>

      <div class="dp-hm-tabs" id="hmTabBar" role="tablist" aria-label="全年数据及荣誉切换">
        <button type="button" class="dp-hm-tab active" data-hm-tab="club" role="tab" aria-selected="true">俱乐部数据</button>
        <button type="button" class="dp-hm-tab" data-hm-tab="nt" role="tab" aria-selected="false">国家队数据</button>
        <button type="button" class="dp-hm-tab" data-hm-tab="honors" role="tab" aria-selected="false">全年荣誉</button>
      </div>

      <div class="dp-hm-panes">
        <div class="dp-hm-pane" data-hm-pane="club">
          ${renderSingleScopeStatsHTML(c, 'club')}
        </div>

        <div class="dp-hm-pane is-inactive" data-hm-pane="nt" aria-hidden="true">
          ${renderSingleScopeStatsHTML(c, 'nt')}
        </div>

        <div class="dp-hm-pane is-inactive" data-hm-pane="honors" aria-hidden="true">
          <div class="dp-hm-sec">
            <div class="dp-hm-sec-title"><i class="dp-hm-bar gold"></i><span>${escapeHTML(ah.teamTitle)}</span></div>
            <div class="dp-hm-list">
              ${renderHonorRows(sortedTeam, 'team')}
            </div>
          </div>

          <div class="dp-hm-sec">
            <div class="dp-hm-sec-title"><i class="dp-hm-bar green"></i><span>个人荣誉</span></div>
            <div class="dp-hm-list">
              ${renderHonorRows(ah.personal, 'personal')}
            </div>
          </div>
        </div>
      </div>
    `);

    const tabBar = document.getElementById('hmTabBar');
    if (tabBar) {
      tabBar.addEventListener('click', (e) => {
        const tabBtn = e.target.closest('[data-hm-tab]');
        if (!tabBtn) return;
        const targetTab = tabBtn.dataset.hmTab;
        tabBar.querySelectorAll('[data-hm-tab]').forEach((b) => {
          const active = b.dataset.hmTab === targetTab;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        modalBody.querySelectorAll('[data-hm-pane]').forEach((pane) => {
          const isTarget = pane.dataset.hmPane === targetTab;
          pane.classList.toggle('is-inactive', !isTarget);
          pane.setAttribute('aria-hidden', isTarget ? 'false' : 'true');
          if (isTarget && targetTab === 'honors') {
            pane.scrollTop = 0;
          }
        });
      });
    }
  }

  /* ==================== 实时榜单四栏头像点击：1v1 全年数据多维图对比（仅限 1v1） ==================== */
  const MASTER_COMPARE_DIMS = {
    apps: { key: 'apps', label: '出场数', short: '出场数', decimals: 0, suffix: '', min: 0, clubCap: 50, ntCap: 18 },
    starts: { key: 'starts', label: '首发数', short: '首发数', decimals: 0, suffix: '', min: 0, clubCap: 48, ntCap: 16 },
    goals: { key: 'goals', label: '进球', short: '进球', decimals: 0, suffix: '', min: 0, clubCap: 42, ntCap: 15 },
    assists: { key: 'assists', label: '助攻', short: '助攻', decimals: 0, suffix: '', min: 0, clubCap: 25, ntCap: 10 },
    keyPasses: { key: 'keyPasses', label: '关键传球', short: '关键传球', decimals: 0, suffix: '', min: 0, clubCap: 155, ntCap: 38 },
    xg: { key: 'xg', label: '预期进球', short: '预期进球', decimals: 2, suffix: '', min: 0, clubCap: 31, ntCap: 11 },
    dribblesWon: { key: 'dribblesWon', label: '成功过人', short: '成功过人', decimals: 0, suffix: '', min: 0, clubCap: 205, ntCap: 40 },
    passAccuracy: { key: 'passAccuracy', label: '传球成功率', short: '传球成功率', decimals: 1, suffix: '%', min: 60, clubCap: 95, ntCap: 95 },
    tacklesPerGame: { key: 'tacklesPerGame', label: '场均抢断', short: '场均抢断', decimals: 2, suffix: '', min: 0, clubCap: 2.6, ntCap: 2.5 },
    interceptionsPerGame: { key: 'interceptionsPerGame', label: '场均拦截', short: '场均拦截', decimals: 2, suffix: '', min: 0, clubCap: 1.5, ntCap: 2.1 },
    clearancesPerGame: { key: 'clearancesPerGame', label: '场均解围', short: '场均解围', decimals: 2, suffix: '', min: 0, clubCap: 3.1, ntCap: 2.9 },
    aerialsPerGame: { key: 'aerialsPerGame', label: '场均争顶', short: '场均争顶', decimals: 2, suffix: '', min: 0, clubCap: 2.0, ntCap: 2.6 }
  };

  function get1v1CompareDimensions(candA, candB) {
    const posA = candA.position;
    const posB = candB.position;
    let keys;
    if (posA === 'FW' && posB === 'FW') {
      keys = ['apps', 'starts', 'goals', 'assists', 'keyPasses', 'xg', 'dribblesWon'];
    } else if (posA === 'MF' && posB === 'MF') {
      keys = ['apps', 'starts', 'goals', 'assists', 'keyPasses', 'passAccuracy', 'tacklesPerGame'];
    } else if (posA === 'DF' && posB === 'DF') {
      keys = ['apps', 'starts', 'goals', 'assists', 'passAccuracy', 'tacklesPerGame', 'interceptionsPerGame', 'clearancesPerGame', 'aerialsPerGame'];
    } else if (posA === 'DF' || posB === 'DF') {
      keys = ['apps', 'starts', 'goals', 'assists', 'keyPasses', 'passAccuracy', 'tacklesPerGame', 'interceptionsPerGame', 'clearancesPerGame'];
    } else {
      // FW vs MF：完整覆盖双方核心 9 维指标，基于同一标尺公平对比
      keys = ['apps', 'starts', 'goals', 'assists', 'keyPasses', 'xg', 'dribblesWon', 'passAccuracy', 'tacklesPerGame'];
    }
    return keys.map((k) => MASTER_COMPARE_DIMS[k]);
  }

  function build1v1CompareRadarSVG(candA, candB, scopeKey) {
    const dims = get1v1CompareDimensions(candA, candB);
    const isNt = scopeKey === 'nt';
    const dataA = ((candA.annualSplit || {})[isNt ? 'nt' : 'club']) || {};
    const dataB = ((candB.annualSplit || {})[isNt ? 'nt' : 'club']) || {};

    const colorA = 'var(--dp-color1)';
    const fillA = 'rgba(var(--dp-gold-rgb), 0.20)';
    const colorB = '#4AB3FF';
    const fillB = 'rgba(74, 179, 255, 0.20)';

    const N = dims.length;
    const cx = 184;
    const cy = 138;
    const maxR = 82;
    const labelR = 96;
    const angles = dims.map((_, i) => -Math.PI / 2 + (2 * Math.PI * i) / N);

    const ringPolygon = (ratio) =>
      angles
        .map((a) => `${(cx + maxR * ratio * Math.cos(a)).toFixed(1)},${(cy + maxR * ratio * Math.sin(a)).toFixed(1)}`)
        .join(' ');

    const ringsSVG = [0.25, 0.5, 0.75, 1.0]
      .map((r) => `<polygon points="${ringPolygon(r)}" fill="none" stroke="var(--dp-radar-grid)" stroke-width="1" />`)
      .join('');

    const axesSVG = angles
      .map(
        (a) =>
          `<line x1="${cx}" y1="${cy}" x2="${(cx + maxR * Math.cos(a)).toFixed(1)}" y2="${(cy + maxR * Math.sin(a)).toFixed(1)}" stroke="var(--dp-radar-grid)" stroke-width="1" />`
      )
      .join('');

    const coordsFor = (dataObj) =>
      dims.map((d, i) => {
        const cap = isNt ? d.ntCap : d.clubCap;
        const ratio = normalizeDimRatio(dataObj[d.key], d.min, cap);
        return [cx + maxR * ratio * Math.cos(angles[i]), cy + maxR * ratio * Math.sin(angles[i])];
      });

    const coordsA = coordsFor(dataA);
    const coordsB = coordsFor(dataB);
    const ptsA = coordsA.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const ptsB = coordsB.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

    const dotsA = coordsA
      .map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.7" fill="${colorA}" />`)
      .join('');
    const dotsB = coordsB
      .map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.7" fill="${colorB}" />`)
      .join('');

    const labelsSVG = dims
      .map((d, i) => {
        const a = angles[i];
        const cosA = Math.cos(a);
        const sinA = Math.sin(a);
        const lx = cx + labelR * cosA;
        let ly = cy + labelR * sinA - 2;
        let anchor = 'middle';
        if (cosA > 0.24) anchor = 'start';
        else if (cosA < -0.24) anchor = 'end';

        if (sinA < -0.85) ly -= 8;
        else if (sinA > 0.82) ly += 5;

        const vAStr = formatMetricVal(dataA[d.key], d);
        const vBStr = formatMetricVal(dataB[d.key], d);
        return `
          <text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" font-size="13" fill="var(--dp-color2)" font-weight="600">
            <tspan x="${lx.toFixed(1)}" dy="0">${escapeHTML(d.short)}</tspan>
            <tspan x="${lx.toFixed(1)}" dy="15" font-family="D-DIN Exp, sans-serif" font-size="13" font-weight="700">
              <tspan fill="${colorA}">${escapeHTML(vAStr)}</tspan><tspan fill="var(--dp-color5)"> / </tspan><tspan fill="${colorB}">${escapeHTML(vBStr)}</tspan>
            </tspan>
          </text>
        `;
      })
      .join('');

    return `
      <svg class="dp-cmp-radar-svg" viewBox="0 0 368 276" aria-label="${escapeHTML(candA.name)}与${escapeHTML(candB.name)}1v1多维数据对比图">
        ${ringsSVG}
        ${axesSVG}
        <polygon points="${ptsB}" fill="${fillB}" stroke="${colorB}" stroke-width="2" />
        <polygon points="${ptsA}" fill="${fillA}" stroke="${colorA}" stroke-width="2.2" />
        ${dotsB}
        ${dotsA}
        ${labelsSVG}
      </svg>
    `;
  }

  function render1v1StatBarsHTML(candA, candB, scopeKey) {
    const dims = get1v1CompareDimensions(candA, candB);
    const isNt = scopeKey === 'nt';
    const dataA = ((candA.annualSplit || {})[isNt ? 'nt' : 'club']) || {};
    const dataB = ((candB.annualSplit || {})[isNt ? 'nt' : 'club']) || {};

    return `
      <div class="dp-cmp-bars-list">
        ${dims
          .map((d) => {
            const rawA = Number(dataA[d.key] || 0);
            const rawB = Number(dataB[d.key] || 0);
            const cap = isNt ? d.ntCap : d.clubCap;
            const span = Math.max(0.0001, cap - d.min);
            const pctA = Math.max(6, Math.min(100, ((rawA - d.min) / span) * 100));
            const pctB = Math.max(6, Math.min(100, ((rawB - d.min) / span) * 100));
            const winA = rawA > rawB + 1e-6;
            const winB = rawB > rawA + 1e-6;
            return `
              <div class="dp-cmp-bar-row">
                <div class="dp-cmp-bar-nums">
                  <span class="dp-cmp-val is-left ${winA ? 'is-win' : ''} din-num">${escapeHTML(formatMetricVal(rawA, d))}</span>
                  <span class="dp-cmp-metric-nm">${escapeHTML(d.label)}</span>
                  <span class="dp-cmp-val is-right ${winB ? 'is-win' : ''} din-num">${escapeHTML(formatMetricVal(rawB, d))}</span>
                </div>
                <div class="dp-cmp-dual-track">
                  <div class="dp-cmp-half-track is-left"><div class="dp-cmp-half-fill is-left" style="width:${pctA.toFixed(1)}%"></div></div>
                  <div class="dp-cmp-half-track is-right"><div class="dp-cmp-half-fill is-right" style="width:${pctB.toFixed(1)}%"></div></div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function open1v1CompareModal(primaryId, initialOpponentId = null) {
    ensureRankAvatarsPackLoaded();
    const players = DATA.candidates.map(raw => state.standings.candidates.find(p => p.id === raw.id) || raw);
    const first = players.find(p => p.id === primaryId);
    if (!first) return;
    const pair = [first, players.find(p => p.id === initialOpponentId && p !== first)];
    let editing = pair[1] ? null : 1;
    let scope = 'club';

    function fighter(p, side) {
      const cls = side === 0 ? 'is-left' : 'is-right';
      if (!p) {
        return `<div class="dp-cmp-fighter ${cls} is-empty">
          <div class="dp-cmp-f-ava">+</div>
          <span class="dp-cmp-f-name">选择对手</span>
        </div>`;
      }
      const team = scope === 'nt' ? p.nation : ((p.annualHonors?.teamLabel || '').split('/')[0].trim() || p.club);
      const active = editing === side;
      const action = active ? '取消' : '换人';
      return `<button type="button" class="dp-cmp-fighter ${cls}" data-change-side="${side}"
          aria-expanded="${active}" aria-label="${escapeHTML(p.name)}，${action}">
        <span class="dp-cmp-f-ava">${renderPlayerBust(p, 'pod')}</span>
        <span class="dp-cmp-f-name">${escapeHTML(p.name)}</span>
        <span class="dp-cmp-f-meta">${renderTeamLogosHTML(team, 'sm')}<span>${action}</span></span>
      </button>`;
    }

    function picker() {
      const blocked = pair[1 - editing];
      return `<div class="dp-cmp-picker-box">
        <div class="dp-cmp-picker-lbl">${editing === 0 ? '选择左侧球员' : '选择右侧球员'}</div>
        <div class="dp-cmp-picker-grid">${players.filter(p => p !== blocked).map(p => `
          <button type="button" class="dp-cmp-pick-item ${p === pair[editing] ? 'is-selected' : ''}"
            data-pick-opponent="${p.id}" aria-label="${escapeHTML(p.name)}" aria-pressed="${p === pair[editing]}">
            <span class="dp-cmp-pick-ava">${renderPlayerBust(p, 'list')}</span>
            <span class="dp-cmp-pick-nm">${escapeHTML(p.name.split('-').pop())}</span>
          </button>`).join('')}
        </div>
      </div>`;
    }

    function chart() {
      const [left, right] = pair;
      return `<div class="dp-cmp-scope-tabs">
        <button type="button" class="dp-cmp-scope-tab ${scope === 'club' ? 'active' : ''}" aria-pressed="${scope === 'club'}" data-cmp-scope="club">俱乐部数据</button>
        <button type="button" class="dp-cmp-scope-tab ${scope === 'nt' ? 'active' : ''}" aria-pressed="${scope === 'nt'}" data-cmp-scope="nt">国家队数据</button>
      </div>
      <div class="dp-hm-radar-box">${build1v1CompareRadarSVG(left, right, scope)}</div>
      ${render1v1StatBarsHTML(left, right, scope)}`;
    }

    function renderCompareView() {
      modalBody.innerHTML = `<div class="dp-cmp-head-title">球员 PK</div>
        <div class="dp-cmp-vs-stage">
          ${fighter(pair[0], 0)}
          <span class="dp-cmp-vs-emblem din-num">VS</span>
          ${fighter(pair[1], 1)}
        </div>
        ${editing === null ? chart() : picker()}`;
      modalSheet.scrollTop = 0;
    }

    openModal('');
    modalSheet.classList.add('is-compare');
    renderCompareView();
    modalBody.onclick = ev => {
      const button = ev.target.closest('button');
      if (!button) return;
      const { changeSide, pickOpponent, cmpScope } = button.dataset;
      if (changeSide !== undefined) {
        const side = Number(changeSide);
        editing = editing === side ? (pair[1] ? null : 1) : side;
      } else if (pickOpponent && editing !== null) {
        const picked = players.find(p => p.id === pickOpponent && p !== pair[1 - editing]);
        if (!picked) return;
        pair[editing] = picked;
        editing = pair[1] ? null : 1;
      } else if (cmpScope && cmpScope !== scope) {
        scope = cmpScope;
      } else {
        return;
      }
      renderCompareView();
    };
  }

  function openPlayerCardPreviewModal(candidateId) {
    const c =
      state.standings.candidates.find((item) => item.id === candidateId) ||
      DATA.candidates.find((item) => item.id === candidateId);
    if (!c) return;

    const readyHdUrl = hdCardReadyMap.get(c.id);
    const instantSrc = readyHdUrl || getPlayerPhotoUrl(c) || getPlayerHdPhotoUrl(c);
    openModal(
      `<img id="playerCardHdImg" class="pcard-hd-pure-img" data-preview-id="${escapeHTML(c.id)}" src="${escapeHTML(instantSrc)}" alt="${escapeHTML(c.name)}" />`,
      { pureImage: true }
    );

    if (!readyHdUrl) {
      preloadPlayerHdCard(c.id).then((loadedHdUrl) => {
        if (!loadedHdUrl) return;
        const imgEl = document.getElementById('playerCardHdImg');
        if (imgEl && imgEl.dataset.previewId === c.id && imgEl.src !== loadedHdUrl) {
          imgEl.src = loadedHdUrl;
        }
      });
    }
  }

  function openRulesModal() {
    const dcfg = state.dynamicConfig || {};
    const ruleSub = (dcfg.ruleSubtitle && dcfg.ruleSubtitle.trim()) || '统计周期 2026.01.01 - 2026.12.15';
    const ruleNote =
      (dcfg.ruleVoteNote && dcfg.ruleVoteNote.trim()) || '每个懂球帝账号限投一次，每次最多投给三名球员。';

    openModal(`
      <h3 class="modal-title">2026年度MVP评选规则</h3>
      <p class="modal-subtitle">${escapeHTML(ruleSub)}</p>

      <div class="rule-block">
        <h4>一、 三维投票比例权重</h4>
        <div class="math-box">总得票率 = 50%球迷票 + 25%官方均分 + 25%D站球迷均分</div>
        <ul class="rule-list">
          <li>• <strong>球迷票数 (50%)</strong>：候选人 H5 得票占 10 人总票数比例。</li>
          <li>• <strong>官方均分 (25%)</strong>：全年俱乐部+国家队赛事与出场时间加权均分折算票比。</li>
          <li>• <strong>D站球迷均分 (25%)</strong>：全年出场比赛 D站赛后评分 10% 去极值均分折算票比。</li>
        </ul>
      </div>

      <div class="rule-block" style="margin-bottom:0;">
        <h4>二、 投票说明</h4>
        <p style="font-size:12px;color:var(--dp-color4);line-height:18px;">
          ${escapeHTML(ruleNote)}
        </p>
      </div>
    `);
  }

  function openEnvInterceptModal(envType) {
    const isRealStrict = Boolean(DEPLOY_CFG.requireDqdAppLogin || IS_PROD_VIEW);
    if (envType === 'wechat') {
      const btnLbl = isRealStrict ? '打开懂球帝 APP 绑定账号投票' : '模拟唤起 APP 并提交选票';
      openModal(`
        <h3 class="modal-title">请在懂球帝 APP 内完成投票</h3>
        <p class="modal-subtitle">每个懂球帝账号限投一次，每次最多投给三名球员</p>
        <div class="rule-block">
          <p style="font-size:13px;color:var(--dp-color4);line-height:20px;">
            为确保选票与真实懂球帝账号唯一绑定，点击下方按钮将唤起懂球帝客户端，自动登录并带入你已选的球员。
          </p>
        </div>
        <button type="button" class="modal-primary-btn" id="btnWakeAppNow">${btnLbl}</button>
      `);
      document.getElementById('btnWakeAppNow').addEventListener('click', () => {
        if (isRealStrict) {
          window.location.href = buildWakeDqdAppUrl();
          return;
        }
        state.env = 'app_logged';
        closeModal();
        commitBallotSubmission();
      });
    } else {
      const btnLbl = hasNativeDqdContainer() ? '立即唤起懂球帝登录' : '模拟登录并提交选票';
      openModal(`
        <h3 class="modal-title">懂球帝账号登录绑定</h3>
        <p class="modal-subtitle">每个懂球帝账号限投一次，每次最多投给三名球员</p>
        <div class="rule-block">
          <p style="font-size:13px;color:var(--dp-color4);line-height:20px;">
            登录后将自动绑定你的懂球帝 UID 与昵称并完成本次选票计入。
          </p>
        </div>
        <button type="button" class="modal-primary-btn" id="btnSimLoginNow">${btnLbl}</button>
      `);
      document.getElementById('btnSimLoginNow').addEventListener('click', () => {
        if (hasNativeDqdContainer()) {
          closeModal();
          triggerNativeDqdLogin(true);
          return;
        }
        state.env = 'app_logged';
        closeModal();
        commitBallotSubmission();
      });
    }
  }

  /* ==================== 分享海报生成 (方式① 未投通用邀请海报 + 方式B 已投 1~3 张球星卡同框海报) ==================== */
  const posterImageCache = new Map();

  function loadPosterImage(src) {
    if (!src) return Promise.resolve(null);
    const resolved = resolveAssetUrl(src);
    if (posterImageCache.has(resolved)) return posterImageCache.get(resolved);
    const p = new Promise((resolve) => {
      const img = new Image();
      if (/^https?:\/\//i.test(resolved) && !resolved.startsWith(window.location.origin)) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = resolved;
    });
    posterImageCache.set(resolved, p);
    return p;
  }

  function drawPosterCard(ctx, img, x, y, w, h) {
    ctx.save();
    ctx.fillStyle = '#1D2328';
    ctx.fillRect(x, y, w, h);
    if (img) ctx.drawImage(img, x, y, w, h);
    ctx.restore();
  }

  async function openPosterModal() {
    // 统一所有用户（无论已投票或未投票）均展示 10 位球星竖版错落群像分享海报
    const isFinale = false;
    const mode = 'invite';
    const allPicked = [];
    const reviewerNo = state.myReviewerNo || state.participantCount;
    const modalTitle = '分享海报';
    const btnText = '分享投票链接';

    openModal(`
      <h3 class="modal-title" style="margin-bottom:12px;">${escapeHTML(modalTitle)}</h3>
      <div class="poster-preview-wrap">
        <canvas id="mvpPosterCanvas" class="poster-canvas" width="720" height="990"></canvas>
        <img id="mvpPosterImg" class="poster-canvas hidden" alt="2026年度MVP分享海报" />
        <button type="button" class="modal-primary-btn" id="btnDownloadPoster">${escapeHTML(btnText)}</button>
      </div>
    `);

    const canvas = document.getElementById('mvpPosterCanvas');
    const posterImg = document.getElementById('mvpPosterImg');
    await drawPosterCanvas(canvas, { mode, allPicked, reviewerNo, isFinale });

    try {
      if (canvas && canvas.isConnected) {
        const posterDataUrl = canvas.toDataURL('image/png');
        if (posterImg && posterDataUrl) {
          posterImg.src = posterDataUrl;
          posterImg.classList.remove('hidden');
          canvas.classList.add('hidden');
        }
      }
    } catch (e) {
      // keep canvas visible as fallback
    }

    const dlBtn = document.getElementById('btnDownloadPoster');
    if (dlBtn) {
      dlBtn.addEventListener('click', async () => {
        let shareUrl = window.location.href.split('#')[0];
        try {
          const u = new URL(window.location.href);
          u.pathname = u.pathname.replace(/\/(index|bottom-nav)\.html$/, '/mvp.html');
          u.hash = '';
          shareUrl = u.toString();
        } catch (_) {}

        const shareTitle = '2026赛季懂球帝足坛年度MVP评选';
        const shareDesc =
          mode !== 'invite' && allPicked.length > 0 && !isFinale
            ? `我已投给 ${allPicked.map((p) => p.name).join('、')}，快来懂球帝投出你的年度MVP！`
            : '10大足坛巨星巅峰竞逐，快来懂球帝投出你的年度MVP！';
        const copyPayload = `${shareTitle}｜${shareDesc} ${shareUrl}`;

        async function copyShareText(text) {
          if (navigator.clipboard && window.isSecureContext) {
            try {
              await navigator.clipboard.writeText(text);
              return true;
            } catch (_) {}
          }
          try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', 'readonly');
            ta.style.position = 'fixed';
            ta.style.top = '-9999px';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            ta.setSelectionRange(0, text.length);
            const ok = document.execCommand('copy');
            document.body.removeChild(ta);
            return ok;
          } catch (_) {
            return false;
          }
        }

        // 1. 懂球帝 App 端内优先唤起客户端原生分享面板，并同步写入剪贴板兜底
        if (
          IS_IN_DQD_APP &&
          window.WebViewJavascriptBridge &&
          typeof window.WebViewJavascriptBridge.callHandler === 'function'
        ) {
          copyShareText(copyPayload);
          try {
            const iconUrl = new URL(resolveAssetUrl('./assets/brand/dqd-icon.png'), shareUrl).toString();
            window.WebViewJavascriptBridge.callHandler('share', {
              title: shareTitle,
              content: shareDesc,
              url: shareUrl,
              image_url: iconUrl
            });
            return;
          } catch (_) {}
        }

        // 2. 移动端系统浏览器支持 Web Share API 时直接拉起原生链接分享面板
        if (IS_MOBILE_TOUCH && typeof navigator.share === 'function') {
          try {
            await navigator.share({
              title: shareTitle,
              text: shareDesc,
              url: shareUrl
            });
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;
          }
        }

        // 3. 通用剪贴板一键复制投票链接（兼容 HTTP 局域网与桌面浏览器）
        const copied = await copyShareText(copyPayload);
        showToast(copied ? '投票链接已复制，快去分享给好友吧' : `请复制投票链接分享：${shareUrl}`);
      });
    }
  }

  async function drawPosterCanvas(canvas, { mode, allPicked, reviewerNo, isFinale }) {
    if (!canvas) return;
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => {});
    }

    // 预加载所需图片（官方Logo + 丝绸底图 + 未投票竖版错落十人群像 或 已投 1~3 张无边框球星卡）
    const enrichedMap = {};
    state.standings.candidates.forEach((c) => {
      enrichedMap[c.id] = c;
    });
    const tenCandidates = DATA.candidates.map((raw) => enrichedMap[raw.id] || raw);
    const targetPlayers = mode === 'invite' ? tenCandidates : allPicked;

    const brandSrc =
      (window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS.logo_white) ||
      resolveAssetUrl('./assets/brand/dqd-logo-white.png');
    const isLocalEnv = (window.location.protocol === 'file:' || !window.location.hostname || /^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(window.location.hostname || ''));
    const silkBgSrc = (window.location.protocol === 'file:' && window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS.silk_poster)
      ? window.__MVP_FAST_IMGS.silk_poster
      : isLocalEnv
      ? './assets/brand/black-gold-silk-sm.jpg'
      : 'https://hhbhszxclkmdzsgbjkma.supabase.co/storage/v1/object/public/mvp-assets/v9/black-gold-silk-sm-v90.jpg';
    const verticalGroupPrimary = (window.location.protocol === 'file:' && window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS.poster_vertical)
      ? window.__MVP_FAST_IMGS.poster_vertical
      : isLocalEnv
      ? './assets/brand/poster-10-vertical.png'
      : 'https://hhbhszxclkmdzsgbjkma.supabase.co/storage/v1/object/public/mvp-assets/v9/poster-10-vertical-v95.png';

    let brandImg = null;
    let silkBgImg = null;
    let verticalGroupImg = null;
    let playerImgs = [];

    if (mode === 'invite') {
      [brandImg, silkBgImg, verticalGroupImg] = await Promise.all([
        loadPosterImage(brandSrc),
        loadPosterImage(silkBgSrc),
        loadPosterImage(verticalGroupPrimary)
      ]);
      if (!verticalGroupImg && !isLocalEnv) {
        verticalGroupImg = await loadPosterImage('./assets/brand/poster-10-vertical.png');
      }
    } else {
      const loaded = await Promise.all([
        loadPosterImage(brandSrc),
        loadPosterImage(silkBgSrc),
        ...targetPlayers.map((p) => loadPosterImage(getPlayerPhotoUrl(p, true)))
      ]);
      brandImg = loaded[0];
      silkBgImg = loaded[1];
      playerImgs = loaded.slice(2);
    }

    // 跨平台真斜体白字绘制（使用 Canvas 水平斜切矩阵，确保 iOS/Android 中文与英文均呈现标准运动海报斜体）
    function fillItalicText(ctx2d, str, x, y, maxW) {
      ctx2d.save();
      ctx2d.translate(x, y);
      ctx2d.transform(1, 0, -0.20, 1, 0, 0);
      if (typeof maxW === 'number') {
        ctx2d.fillText(str, 0, 0, maxW);
      } else {
        ctx2d.fillText(str, 0, 0);
      }
      ctx2d.restore();
    }

    // 防止用户快速关闭弹窗后空绘
    if (!canvas.isConnected) return;

    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;

    // Canvas 颜色取自同一套界面色板。
    const palette = getComputedStyle(document.documentElement);
    const accent = palette.getPropertyValue('--dp-color1').trim() || '#E7AD52';
    const accentRGB = palette.getPropertyValue('--dp-gold-rgb').trim() || '231, 173, 82';
    ctx.fillStyle = '#090A0D';
    ctx.fillRect(0, 0, W, H);
    if (silkBgImg) {
      ctx.save();
      ctx.globalAlpha = 0.98;
      const iw = silkBgImg.naturalWidth || W;
      const ih = silkBgImg.naturalHeight || H;
      const scale = Math.max(W / iw, H / ih);
      const sw = W / scale;
      const sh = H / scale;
      const sx = (iw - sw) / 2;
      const sy = (ih - sh) / 2;
      ctx.drawImage(silkBgImg, sx, sy, sw, sh, 0, 0, W, H);
      ctx.restore();
    } else {
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#12100D');
      bg.addColorStop(0.5, '#0B0C10');
      bg.addColorStop(1, '#07080A');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
    }

    const topGlow = ctx.createRadialGradient(W * 0.5, 110, 20, W * 0.5, 110, 340);
    topGlow.addColorStop(0, `rgba(${accentRGB}, 0.14)`);
    topGlow.addColorStop(1, `rgba(${accentRGB}, 0)`);
    ctx.fillStyle = topGlow;
    ctx.fillRect(0, 0, W, 360);

    const centerGlow = ctx.createRadialGradient(W * 0.5, 500, 20, W * 0.5, 500, 325);
    centerGlow.addColorStop(0, `rgba(${accentRGB}, 0.23)`);
    centerGlow.addColorStop(1, `rgba(${accentRGB}, 0)`);
    ctx.fillStyle = centerGlow;
    ctx.fillRect(0, 170, W, 665);

    // 2. 顶部居中：懂球帝官方绿标白字组合 + 下方大字号正体「2026 足坛年度MVP」
    const logoH = 54;
    const logoW = Math.round(logoH * (423 / 108)); // 212px
    const logoX = Math.round((W - logoW) / 2);
    const logoY = 46;
    if (brandImg) {
      ctx.drawImage(brandImg, logoX, logoY, logoW, logoH);
    }

    const yearStr = '2026';
    const titleStr = '足坛年度MVP';
    ctx.font = '700 68px "D-DIN Exp", sans-serif';
    const yearW = ctx.measureText(yearStr).width;
    ctx.font = '800 62px "Source Han Sans SC", "PingFang SC", sans-serif';
    const titleW = ctx.measureText(titleStr).width;
    const titleGap = 16;
    const titleStartX = (W - (yearW + titleGap + titleW)) / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.50)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.textAlign = 'left';
    ctx.fillStyle = accent;
    ctx.font = '700 68px "D-DIN Exp", sans-serif';
    ctx.fillText(yearStr, titleStartX, 174);
    ctx.fillStyle = '#F7F7F7';
    ctx.font = '800 62px "Source Han Sans SC", "PingFang SC", sans-serif';
    ctx.fillText(titleStr, titleStartX + yearW + titleGap, 174);
    ctx.restore();

    // 3. 中央主视觉区（无任何黑框底衬，直接融入黑金丝绸底纹）
    if (mode === 'invite') {
      // ========== 未投票通用邀请海报：顶图10位球星紧凑均衡四层竖版错落群像 ==========
      if (verticalGroupImg) {
        ctx.drawImage(verticalGroupImg, 0, 190, 720, 645);
      }
    } else if (targetPlayers.length === 1) {
      // ========== 已投 1 票 / 开奖日单人主卡（无黑框） ==========
      const primary = targetPlayers[0];
      const pw = 296;
      const ph = 370;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 26;
      ctx.shadowOffsetY = 10;
      drawPosterCard(ctx, playerImgs[0], W / 2 - pw / 2, 256, pw, ph);
      ctx.restore();

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#F7F7F7';
      ctx.font = '700 44px "Source Han Sans SC", "PingFang SC", sans-serif';
      ctx.fillText(primary.name, W / 2, 688, W - 96);
      ctx.restore();
    } else if (targetPlayers.length === 2) {
      // ========== 已投 2 票：双星球星卡错落并排（无黑框） ==========
      const pw = 254;
      const ph = 317.5;
      const gap = 36;
      const startX = (W - (pw * 2 + gap)) / 2;

      targetPlayers.forEach((p, idx) => {
        const cx = startX + idx * (pw + gap);
        const cy = idx === 0 ? 268 : 300;
        const centerX = cx + pw / 2;
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 10;
        drawPosterCard(ctx, playerImgs[idx], cx, cy, pw, ph);
        ctx.restore();

        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#F7F7F7';
        ctx.font = '700 34px "Source Han Sans SC", "PingFang SC", sans-serif';
        ctx.fillText(p.name, centerX, cy + ph + 52, pw + 20);
        ctx.restore();
      });
    } else {
      // ========== 已投 3 票：三星球星卡错落并排（无黑框） ==========
      const pw = 196;
      const ph = 245;
      const gap = 18;
      const startX = (W - (pw * 3 + gap * 2)) / 2;

      targetPlayers.forEach((p, idx) => {
        const cx = startX + idx * (pw + gap);
        const cy = idx === 1 ? 280 : 316;
        const centerX = cx + pw / 2;
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 22;
        ctx.shadowOffsetY = 10;
        drawPosterCard(ctx, playerImgs[idx], cx, cy, pw, ph);
        ctx.restore();

        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#F7F7F7';
        ctx.font = '700 27px "Source Han Sans SC", "PingFang SC", sans-serif';
        ctx.fillText(p.name, centerX, cy + ph + 48, pw + 14);
        ctx.restore();
      });
    }

    // 4. 底部无框扫码引导区：柔和渐变暗角 + 斜体大白字「上懂球帝，投出你的年度MVP」+ 二维码
    const bottomVignette = ctx.createLinearGradient(0, 770, 0, H);
    bottomVignette.addColorStop(0, 'rgba(7, 8, 11, 0)');
    bottomVignette.addColorStop(0.45, 'rgba(7, 8, 11, 0.42)');
    bottomVignette.addColorStop(1, 'rgba(7, 8, 11, 0.68)');
    ctx.fillStyle = bottomVignette;
    ctx.fillRect(0, 770, W, H - 770);

    const qrSize = 126;
    const qrX = W - 52 - qrSize; // 542
    const qrY = 820;
    const textX = 52;
    const maxLeftTextW = qrX - textX - 24; // 466px

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#F7F7F7';
    ctx.font = '700 34px "Source Han Sans SC", "PingFang SC", sans-serif';
    fillItalicText(ctx, '上懂球帝，投出你的年度MVP', textX, qrY + qrSize / 2 + 2, maxLeftTextW);
    ctx.restore();

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(qrX, qrY, qrSize, qrSize);
    const qrTargetUrl =
      (state.dynamicConfig && state.dynamicConfig.posterQrUrl && state.dynamicConfig.posterQrUrl.trim()) ||
      buildCleanVotingShareUrl();
    if (window.MVP_QR && typeof window.MVP_QR.encode === 'function') {
      const qr = window.MVP_QR.encode(qrTargetUrl);
      const quiet = 3;
      const totalModules = qr.size + quiet * 2;
      const cell = qrSize / totalModules;
      ctx.fillStyle = '#0C1014';
      for (let r = 0; r < qr.size; r++) {
        for (let c = 0; c < qr.size; c++) {
          if (qr.modules[r][c]) {
            const px = qrX + (c + quiet) * cell;
            const py = qrY + (r + quiet) * cell;
            ctx.fillRect(px, py, Math.ceil(cell * 100) / 100 + 0.08, Math.ceil(cell * 100) / 100 + 0.08);
          }
        }
      }
    }
  }

  /* ==================== 2026 足坛年度最佳球员（MVP）全屏加冕结算画面 & 加冕海报 ==================== */
  let finaleAutoOpenedOnce = false;
  let lastRenderedFinaleSig = '';

  function getFinaleTopThree() {
    const list = (state.standings && state.standings.candidates) || [];
    if (!list.length) return { winner: null, runnerUp: null, third: null };
    if (PREVIEW_WINNER_ID) {
      const custom = list.find((c) => c.id === PREVIEW_WINNER_ID);
      if (custom) {
        const rest = list.filter((c) => c.id !== custom.id);
        return { winner: custom, runnerUp: rest[0] || null, third: rest[1] || null };
      }
    }
    return { winner: list[0] || null, runnerUp: list[1] || null, third: list[2] || null };
  }

  function getPlayerCutoutSrc(candidate, forCanvas = false) {
    if (!candidate) return '';
    if (window.location.protocol === 'file:' && window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS[`cutout:${candidate.id}`]) {
      return window.__MVP_FAST_IMGS[`cutout:${candidate.id}`];
    }
    const isLocalEnv =
      window.location.protocol === 'file:' ||
      !window.location.hostname ||
      /^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(window.location.hostname || '');
    const localUrl =
      (DATA.playerCutoutFallbacks && DATA.playerCutoutFallbacks[candidate.id]) ||
      `./assets/cutouts/${candidate.id}.png?v=9.8`;
    const cdnUrl = DATA.playerCutouts && DATA.playerCutouts[candidate.id];
    if (isLocalEnv) return localUrl;
    return cdnUrl || localUrl;
  }

  function getPlayerCutoutFallbackSrc(candidate) {
    if (!candidate) return '';
    return (
      (DATA.playerCutoutFallbacks && DATA.playerCutoutFallbacks[candidate.id]) ||
      `./assets/cutouts/${candidate.id}.png?v=9.8`
    );
  }

  function renderFinaleReopenBanner() {
    const navEl = document.getElementById('pageNavTabs');
    if (!navEl) return;
    let barEl = document.getElementById('finaleReopenBar');

    if (state.stage !== 'finale') {
      if (barEl) barEl.classList.add('hidden');
      return;
    }

    const { winner } = getFinaleTopThree();
    if (!winner) return;

    if (!barEl) {
      barEl = document.createElement('div');
      barEl.id = 'finaleReopenBar';
      barEl.className = 'dp-finale-reopen-bar';
      barEl.setAttribute('role', 'button');
      barEl.setAttribute('tabindex', '0');
      navEl.insertAdjacentElement('afterend', barEl);
      barEl.addEventListener('click', () => openFinaleSettlementOverlay());
      barEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          openFinaleSettlementOverlay();
        }
      });
    }

    const sig = `${winner.id}:${winner.activeDisplayScore.toFixed(2)}`;
    if (barEl.dataset.sig !== sig) {
      barEl.dataset.sig = sig;
      barEl.innerHTML = `
        <div class="dp-frb-left">
          <div class="dp-frb-ava">${renderPlayerBust(winner, 'list')}</div>
          <div class="dp-frb-meta">
            <span class="dp-frb-kicker">👑 2026 足坛年度最佳球员 · 已定榜</span>
            <span class="dp-frb-title">${escapeHTML(winner.name)}<b class="din-num">${winner.activeDisplayScore.toFixed(2)}%</b></span>
          </div>
        </div>
        <span class="dp-frb-btn">结算画面 <span aria-hidden="true">›</span></span>
      `;
      hydrateFastPackImages();
    }
    barEl.classList.remove('hidden');
  }

  function buildFinaleOverlayHTML(winner, runnerUp, third) {
    const ah = winner.annualHonors || {};
    const ss = winner.seasonStats || {};
    const teamLabel = ah.teamLabel || `${winner.club} / ${winner.nation}`;
    const brandSrc =
      (window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS.logo_white) ||
      resolveAssetUrl('./assets/brand/dqd-logo-white.png');
    const cutoutPrimary = getPlayerCutoutSrc(winner, false);
    const cutoutFallback = getPlayerCutoutFallbackSrc(winner);

    const isDf = winner.position === 'DF';
    const clubSplit = (winner.annualSplit && winner.annualSplit.club) || {};
    const kpis = [
      { val: `${ss.apps || 0}场`, lbl: '全年出场' },
      isDf
        ? { val: `${(clubSplit.passAccuracy || 90).toFixed(1)}%`, lbl: '传球成功率' }
        : { val: `${ss.goals != null ? ss.goals : 0}球`, lbl: '全年进球' },
      isDf
        ? { val: `${(clubSplit.clearancesPerGame || 2.8).toFixed(2)}`, lbl: '场均解围' }
        : { val: `${ss.assists != null ? ss.assists : 0}助`, lbl: '全年助攻' },
      { val: ss.extraValue || 'NO.1', lbl: ss.extraLabel || '综合排名' }
    ];

    const maxDimRef = Math.max(28, winner.sharesPct.fan, winner.sharesPct.official, winner.sharesPct.dqd);
    const dims = [
      {
        name: '球迷票数',
        weight: '50%',
        metric: `${formatNumber(winner.metrics.votes)} 票`,
        share: `${winner.sharesPct.fan.toFixed(1)}%`,
        contrib: `+${winner.contributions.fanVote.toFixed(2)}%`,
        pct: Math.min(100, Math.max(16, (winner.sharesPct.fan / maxDimRef) * 100))
      },
      {
        name: '官方均分',
        weight: '25%',
        metric: `${winner.metrics.officialWeighted.toFixed(2)} 分`,
        share: `${winner.sharesPct.official.toFixed(1)}%`,
        contrib: `+${winner.contributions.officialRating.toFixed(2)}%`,
        pct: Math.min(100, Math.max(16, (winner.sharesPct.official / maxDimRef) * 100))
      },
      {
        name: 'D站球迷均分',
        weight: '25%',
        metric: `${winner.metrics.dqdTrimmed.toFixed(2)} 分`,
        share: `${winner.sharesPct.dqd.toFixed(1)}%`,
        contrib: `+${winner.contributions.dqdRating.toFixed(2)}%`,
        pct: Math.min(100, Math.max(16, (winner.sharesPct.dqd / maxDimRef) * 100))
      }
    ];

    const isChampItem = (t) => t.includes('冠军') && !t.includes('亚军');
    const rawHonors = [
      ...(ah.personal || []),
      ...(ah.team || []).filter((t) => isChampItem(t)),
      ...(ah.team || []).filter((t) => !isChampItem(t))
    ];
    const withTrophy = [];
    const withoutTrophy = [];
    rawHonors.forEach((item) => {
      const cup = resolveHonorTrophyUrl(item);
      if (cup) withTrophy.push({ title: item, cup });
      else if (isChampItem(item) || (ah.personal || []).includes(item)) withoutTrophy.push({ title: item, cup: '' });
    });
    const displayHonors = [...withTrophy, ...withoutTrophy].slice(0, 8);

    const honorsGridHTML = displayHonors
      .map(
        (h) => `
          <div class="dp-finale-honor-item ${h.cup ? 'has-cup' : ''}">
            <span class="dp-finale-honor-txt">${escapeHTML(h.title)}</span>
            ${h.cup ? `<img src="${escapeHTML(h.cup)}" alt="${escapeHTML(h.title)}" class="dp-finale-cup-img" decoding="async" />` : ''}
          </div>
        `
      )
      .join('');

    return `
      <div class="dp-finale-shell">
        <div class="dp-finale-topbar">
          <div class="dp-finale-brand">
            <img src="${escapeHTML(brandSrc)}" alt="懂球帝" class="dp-official-logo" width="86" height="22" />
            <span class="dp-finale-lock-tag">最终结算定榜</span>
          </div>
          <button type="button" class="dp-finale-close" data-finale-close aria-label="关闭结算画面">✕</button>
        </div>

        <section class="dp-finale-hero">
          <div class="dp-finale-crown-row">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M3 18h18v2H3v-2zm0-2l2-9 5 4 2-6 2 6 5-4 2 9H3z"/>
            </svg>
            <span>DONGQIUDI 2026 ANNUAL MVP</span>
          </div>
          <h2 class="dp-finale-headline">2026 足坛年度最佳球员</h2>

          <div class="dp-finale-stage">
            <div class="dp-finale-halo" aria-hidden="true"></div>
            <svg class="dp-finale-laurel-svg" viewBox="0 0 240 240" fill="none" aria-hidden="true">
              <circle cx="120" cy="120" r="102" stroke="#E7AD52" stroke-width="1" stroke-dasharray="4 5" />
              <circle cx="120" cy="120" r="86" stroke="#E7AD52" stroke-width="0.7" opacity="0.65" />
              <path d="M52 178 C30 142, 34 86, 72 52" stroke="#E7AD52" stroke-width="1.6" stroke-linecap="round"/>
              <path d="M188 178 C210 142, 206 86, 168 52" stroke="#E7AD52" stroke-width="1.6" stroke-linecap="round"/>
            </svg>
            <span class="dp-finale-num-wm din-num" aria-hidden="true">#${winner.number}</span>
            <img
              src="${escapeHTML(cutoutPrimary)}"
              onerror="this.onerror=null;this.src='${escapeHTML(cutoutFallback)}';"
              alt="${escapeHTML(winner.name)}"
              class="dp-finale-cutout"
              fetchpriority="high"
            />
          </div>

          <div class="dp-finale-identity">
            <div class="dp-finale-name-row">
              <h3 class="dp-finale-winner-name">${escapeHTML(winner.name)}</h3>
              <span class="dp-finale-winner-num din-num">#${winner.number}</span>
            </div>
            <div class="dp-finale-winner-team">
              <span>${escapeHTML(winner.positionLabel || getPosShortCn(winner.position))} ·</span>
              ${renderTeamLogosHTML(teamLabel, 'md')}
            </div>

            <div class="dp-finale-kpi-strip">
              ${kpis
                .map(
                  (k) => `
                    <div class="dp-finale-kpi-cell">
                      <strong class="dp-finale-kpi-val din-num">${escapeHTML(String(k.val))}</strong>
                      <span class="dp-finale-kpi-lbl">${escapeHTML(k.lbl)}</span>
                    </div>
                  `
                )
                .join('')}
            </div>
          </div>
        </section>

        <section class="dp-finale-card" aria-label="最终综合得分与三维明细">
          <div class="dp-finale-score-head">
            <div>
              <div class="dp-finale-score-title">最终综合得分 · 总榜第 1 名</div>
              <div class="dp-finale-score-sub">累计 <span class="din-num">${formatNumber(state.participantCount)}</span> 人参与评选 · 数据已锁定</div>
            </div>
            <div class="dp-finale-total-pct din-num">${winner.activeDisplayScore.toFixed(2)}%</div>
          </div>

          <div class="dp-finale-dim-list">
            ${dims
              .map(
                (d) => `
                  <div class="dp-finale-dim-row">
                    <div class="dp-finale-dim-top">
                      <span class="dp-finale-dim-name">${escapeHTML(d.name)}<em class="dp-finale-dim-w din-num">${d.weight}</em></span>
                      <span class="dp-finale-dim-val">
                        <b class="din-num">${escapeHTML(d.metric)}</b>（占比 <span class="din-num">${d.share}</span>）
                        <span class="dp-finale-dim-contrib din-num">${d.contrib}</span>
                      </span>
                    </div>
                    <div class="dp-finale-bar-track">
                      <div class="dp-finale-bar-fill" style="width:${d.pct.toFixed(1)}%;"></div>
                    </div>
                  </div>
                `
              )
              .join('')}
          </div>

          ${
            runnerUp && third
              ? `<div class="dp-finale-podium-foot">
                  <span>NO.2 <b>${escapeHTML(runnerUp.name)}</b> <span class="din-num">${runnerUp.activeDisplayScore.toFixed(2)}%</span></span>
                  <span>NO.3 <b>${escapeHTML(third.name)}</b> <span class="din-num">${third.activeDisplayScore.toFixed(2)}%</span></span>
                </div>`
              : ''
          }
        </section>

        <section class="dp-finale-card" aria-label="全年核心荣誉">
          <div class="dp-finale-sec-head">
            <div class="dp-finale-sec-title">
              <i class="dp-hm-bar gold"></i>
              <span>2026 全年核心荣誉 · ${escapeHTML(ah.teamTitle || '冠军荣耀')}</span>
            </div>
            <button type="button" class="dp-finale-more-btn" data-finale-open-honors="${escapeHTML(winner.id)}">完整数据 ›</button>
          </div>
          <div class="dp-finale-trophy-grid">
            ${honorsGridHTML}
          </div>
        </section>

        <div class="dp-finale-actions">
          <button type="button" class="dp-finale-btn-ghost" data-finale-view-rank>查看完整榜单</button>
          <button type="button" class="dp-finale-btn-gold" data-finale-save-poster>保存加冕海报</button>
        </div>
      </div>
    `;
  }

  function ensureFinaleOverlayEl() {
    let el = document.getElementById('finaleOverlay');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'finaleOverlay';
    el.className = 'dp-finale-overlay hidden';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', '2026足坛年度最佳球员结算画面');
    document.body.appendChild(el);

    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-finale-close]')) {
        closeFinaleSettlementOverlay();
        return;
      }
      const honorsBtn = e.target.closest('[data-finale-open-honors]');
      if (honorsBtn) {
        openPlayerHonorsModal(honorsBtn.dataset.finaleOpenHonors);
        return;
      }
      if (e.target.closest('[data-finale-view-rank]')) {
        closeFinaleSettlementOverlay();
        state.leaderboardTab = 'overall';
        renderLeaderboard();
        switchPage('rank', true);
        return;
      }
      if (e.target.closest('[data-finale-save-poster]')) {
        const { winner } = getFinaleTopThree();
        if (winner) openCoronationPosterModal(winner);
      }
    });
    return el;
  }

  function refreshOpenFinaleOverlayIfAny() {
    const el = document.getElementById('finaleOverlay');
    if (!el || el.classList.contains('hidden')) return;
    if (state.stage !== 'finale') {
      closeFinaleSettlementOverlay();
      return;
    }
    const { winner, runnerUp, third } = getFinaleTopThree();
    if (!winner) return;
    const sig = `${winner.id}:${winner.activeDisplayScore.toFixed(2)}:${winner.metrics.votes}:${state.participantCount}`;
    if (sig === lastRenderedFinaleSig) return;
    lastRenderedFinaleSig = sig;
    const prevScroll = el.scrollTop;
    el.innerHTML = buildFinaleOverlayHTML(winner, runnerUp, third);
    el.scrollTop = prevScroll;
    hydrateFastPackImages();
  }

  function openFinaleSettlementOverlay() {
    const { winner, runnerUp, third } = getFinaleTopThree();
    if (!winner) return;
    finaleAutoOpenedOnce = true;
    const el = ensureFinaleOverlayEl();
    const sig = `${winner.id}:${winner.activeDisplayScore.toFixed(2)}:${winner.metrics.votes}:${state.participantCount}`;
    if (sig !== lastRenderedFinaleSig || !el.innerHTML) {
      lastRenderedFinaleSig = sig;
      el.innerHTML = buildFinaleOverlayHTML(winner, runnerUp, third);
    }
    el.classList.remove('hidden');
    el.scrollTop = 0;
    document.body.style.overflow = 'hidden';
    hydrateFastPackImages();
  }

  function closeFinaleSettlementOverlay() {
    const el = document.getElementById('finaleOverlay');
    if (el) el.classList.add('hidden');
    if (modalBackdrop.classList.contains('hidden')) {
      document.body.style.overflow = '';
    }
  }

  function maybeAutoOpenFinaleOverlay() {
    if (finaleAutoOpenedOnce || state.stage !== 'finale') return;
    openFinaleSettlementOverlay();
  }

  async function drawCoronationPosterCanvas(canvas, winner) {
    if (!canvas || !winner) return;
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => {});
    }

    const brandSrc =
      (window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS.logo_white) ||
      resolveAssetUrl('./assets/brand/dqd-logo-white.png');
    const isLocalEnv =
      window.location.protocol === 'file:' ||
      !window.location.hostname ||
      /^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(window.location.hostname || '');
    const silkBgSrc =
      window.location.protocol === 'file:' && window.__MVP_FAST_IMGS && window.__MVP_FAST_IMGS.silk_poster
        ? window.__MVP_FAST_IMGS.silk_poster
        : isLocalEnv
        ? './assets/brand/black-gold-silk-sm.jpg'
        : 'https://hhbhszxclkmdzsgbjkma.supabase.co/storage/v1/object/public/mvp-assets/v9/black-gold-silk-sm-v90.jpg';
    const cutoutPrimary = getPlayerCutoutSrc(winner, true);
    const cutoutFallback = getPlayerCutoutFallbackSrc(winner);

    let [brandImg, silkBgImg, cutoutImg] = await Promise.all([
      loadPosterImage(brandSrc),
      loadPosterImage(silkBgSrc),
      loadPosterImage(cutoutPrimary)
    ]);
    if (!cutoutImg && cutoutFallback !== cutoutPrimary) {
      cutoutImg = await loadPosterImage(cutoutFallback);
    }
    if (!canvas.isConnected) return;

    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const palette = getComputedStyle(document.documentElement);
    const accent = palette.getPropertyValue('--dp-color1').trim() || '#E7AD52';
    const accentRGB = palette.getPropertyValue('--dp-gold-rgb').trim() || '231, 173, 82';

    function fillItalicText(ctx2d, str, x, y, maxW) {
      ctx2d.save();
      ctx2d.translate(x, y);
      ctx2d.transform(1, 0, -0.20, 1, 0, 0);
      if (typeof maxW === 'number') ctx2d.fillText(str, 0, 0, maxW);
      else ctx2d.fillText(str, 0, 0);
      ctx2d.restore();
    }

    ctx.fillStyle = '#090A0D';
    ctx.fillRect(0, 0, W, H);
    if (silkBgImg) {
      ctx.save();
      ctx.globalAlpha = 0.98;
      const iw = silkBgImg.naturalWidth || W;
      const ih = silkBgImg.naturalHeight || H;
      const scale = Math.max(W / iw, H / ih);
      const sw = W / scale;
      const sh = H / scale;
      ctx.drawImage(silkBgImg, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, W, H);
      ctx.restore();
    }

    const halo = ctx.createRadialGradient(W * 0.5, 435, 18, W * 0.5, 435, 310);
    halo.addColorStop(0, `rgba(${accentRGB}, 0.30)`);
    halo.addColorStop(0.55, `rgba(${accentRGB}, 0.08)`);
    halo.addColorStop(1, `rgba(${accentRGB}, 0)`);
    ctx.fillStyle = halo;
    ctx.fillRect(0, 150, W, 620);

    // 细金线加冕星环
    ctx.save();
    ctx.strokeStyle = `rgba(${accentRGB}, 0.24)`;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.arc(W / 2, 430, 195, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = `rgba(${accentRGB}, 0.14)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(W / 2, 430, 165, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // 顶部居中官方 Logo + 正体主标题
    const logoH = 50;
    const logoW = Math.round(logoH * (423 / 108));
    if (brandImg) {
      ctx.drawImage(brandImg, Math.round((W - logoW) / 2), 40, logoW, logoH);
    }

    const yearStr = '2026';
    const titleStr = '足坛年度MVP';
    ctx.font = '700 64px "D-DIN Exp", sans-serif';
    const yearW = ctx.measureText(yearStr).width;
    ctx.font = '800 58px "Source Han Sans SC", "PingFang SC", sans-serif';
    const titleW = ctx.measureText(titleStr).width;
    const titleGap = 15;
    const startX = (W - (yearW + titleGap + titleW)) / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.50)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.textAlign = 'left';
    ctx.fillStyle = accent;
    ctx.font = '700 64px "D-DIN Exp", sans-serif';
    ctx.fillText(yearStr, startX, 156);
    ctx.fillStyle = '#F7F7F7';
    ctx.font = '800 58px "Source Han Sans SC", "PingFang SC", sans-serif';
    ctx.fillText(titleStr, startX + yearW + titleGap, 156);

    ctx.textAlign = 'center';
    ctx.fillStyle = accent;
    ctx.font = '700 22px "Source Han Sans SC", "PingFang SC", sans-serif';
    ctx.fillText('✦ 年度最佳球员 · 最终结算加冕 ✦', W / 2, 198);
    ctx.restore();

    // 球衣号码暗纹 + 冠军透明半身像
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = `rgba(${accentRGB}, 0.13)`;
    ctx.font = '700 164px "D-DIN Exp", sans-serif';
    ctx.fillText(`#${winner.number}`, W / 2 + 115, 382);
    ctx.restore();

    if (cutoutImg) {
      const cw = 384;
      const ch = Math.round(cw * (600 / 520)); // 443
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.62)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      ctx.drawImage(cutoutImg, Math.round((W - cw) / 2), 210, cw, ch);
      ctx.restore();
    }

    // 底部渐隐衬底（无黑框，柔和暗角突出加冕得分）
    const bottomVig = ctx.createLinearGradient(0, 585, 0, H);
    bottomVig.addColorStop(0, 'rgba(7, 8, 11, 0)');
    bottomVig.addColorStop(0.28, 'rgba(7, 8, 11, 0.62)');
    bottomVig.addColorStop(1, 'rgba(7, 8, 11, 0.88)');
    ctx.fillStyle = bottomVig;
    ctx.fillRect(0, 585, W, H - 585);

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.textAlign = 'center';

    ctx.fillStyle = '#FAFAFB';
    ctx.font = '800 52px "Source Han Sans SC", "PingFang SC", sans-serif';
    ctx.fillText(winner.name, W / 2, 686, W - 80);

    ctx.fillStyle = '#F8DF8A';
    ctx.font = '700 40px "D-DIN Exp", "PingFang SC", sans-serif';
    ctx.fillText(`最终综合得分  ${winner.activeDisplayScore.toFixed(2)}%`, W / 2, 742);

    ctx.fillStyle = '#DCD5C7';
    ctx.font = '500 18.5px "PingFang SC", sans-serif';
    ctx.fillText(
      `球迷票 ${formatNumber(winner.metrics.votes)}票 (50%) · 官方均分 ${winner.metrics.officialWeighted.toFixed(2)} (25%) · D站均分 ${winner.metrics.dqdTrimmed.toFixed(2)} (25%)`,
      W / 2,
      784,
      W - 72
    );

    const ah = winner.annualHonors || {};
    const isChamp = (t) => t.includes('冠军') && !t.includes('亚军');
    const topHonors = [...(ah.personal || []).slice(0, 2), ...(ah.team || []).filter(isChamp).slice(0, 2)].slice(0, 3);
    if (topHonors.length) {
      ctx.fillStyle = accent;
      ctx.font = '600 19px "PingFang SC", sans-serif';
      ctx.fillText(topHonors.join(' · '), W / 2, 822, W - 84);
    }
    ctx.restore();

    // 底部斜体白字口号 + 二维码
    const qrSize = 122;
    const qrX = W - 52 - qrSize;
    const qrY = 874;
    const textX = 52;
    const maxLeftTextW = qrX - textX - 24;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#F7F7F7';
    ctx.font = '700 33px "Source Han Sans SC", "PingFang SC", sans-serif';
    fillItalicText(ctx, '上懂球帝，见证年度MVP加冕', textX, qrY + qrSize / 2 + 2, maxLeftTextW);
    ctx.restore();

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(qrX, qrY, qrSize, qrSize);
    const qrTargetUrl =
      (state.dynamicConfig && state.dynamicConfig.posterQrUrl && state.dynamicConfig.posterQrUrl.trim()) ||
      buildCleanVotingShareUrl();
    if (window.MVP_QR && typeof window.MVP_QR.encode === 'function') {
      const qr = window.MVP_QR.encode(qrTargetUrl);
      const quiet = 3;
      const totalModules = qr.size + quiet * 2;
      const cell = qrSize / totalModules;
      ctx.fillStyle = '#0C1014';
      for (let r = 0; r < qr.size; r++) {
        for (let c = 0; c < qr.size; c++) {
          if (qr.modules[r][c]) {
            ctx.fillRect(
              qrX + (c + quiet) * cell,
              qrY + (r + quiet) * cell,
              Math.ceil(cell * 100) / 100 + 0.08,
              Math.ceil(cell * 100) / 100 + 0.08
            );
          }
        }
      }
    }
  }

  async function openCoronationPosterModal(winner) {
    if (!winner) return;
    openModal(`
      <h3 class="modal-title" style="margin-bottom:4px;">年度最佳球员加冕海报</h3>
      <p class="modal-subtitle">长按海报可保存至手机相册，或点击下方按钮分享定榜链接</p>
      <div class="poster-preview-wrap">
        <canvas id="mvpCoronationCanvas" class="poster-canvas is-coronation" width="720" height="1040"></canvas>
        <img id="mvpCoronationImg" class="poster-canvas is-coronation hidden" alt="${escapeHTML(winner.name)}2026年度MVP加冕海报" />
        <button type="button" class="modal-primary-btn" id="btnShareCoronationLink">分享加冕结果链接</button>
      </div>
    `);

    const canvas = document.getElementById('mvpCoronationCanvas');
    const imgEl = document.getElementById('mvpCoronationImg');
    await drawCoronationPosterCanvas(canvas, winner);

    try {
      if (canvas && canvas.isConnected) {
        const url = canvas.toDataURL('image/png');
        if (imgEl && url) {
          imgEl.src = url;
          imgEl.classList.remove('hidden');
          canvas.classList.add('hidden');
        }
      }
    } catch (_) {}

    const shareBtn = document.getElementById('btnShareCoronationLink');
    if (shareBtn) {
      shareBtn.addEventListener('click', async () => {
        const shareUrl = buildCleanVotingShareUrl();
        const shareTitle = '2026赛季懂球帝足坛年度MVP揭晓';
        const shareDesc = `${winner.name}以 ${winner.activeDisplayScore.toFixed(2)}% 综合得分加冕 2026 足坛年度最佳球员！`;
        const copyPayload = `${shareTitle}｜${shareDesc} ${shareUrl}`;

        if (
          IS_IN_DQD_APP &&
          window.WebViewJavascriptBridge &&
          typeof window.WebViewJavascriptBridge.callHandler === 'function'
        ) {
          try {
            const iconUrl = new URL(resolveAssetUrl('./assets/brand/dqd-icon.png'), shareUrl).toString();
            window.WebViewJavascriptBridge.callHandler('share', {
              title: shareTitle,
              content: shareDesc,
              url: shareUrl,
              image_url: iconUrl
            });
            return;
          } catch (_) {}
        }

        if (IS_MOBILE_TOUCH && typeof navigator.share === 'function') {
          try {
            await navigator.share({ title: shareTitle, text: shareDesc, url: shareUrl });
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;
          }
        }

        let copied = false;
        if (navigator.clipboard && window.isSecureContext) {
          try {
            await navigator.clipboard.writeText(copyPayload);
            copied = true;
          } catch (_) {}
        }
        if (!copied) {
          try {
            const ta = document.createElement('textarea');
            ta.value = copyPayload;
            ta.setAttribute('readonly', 'readonly');
            ta.style.position = 'fixed';
            ta.style.top = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            copied = document.execCommand('copy');
            document.body.removeChild(ta);
          } catch (_) {}
        }
        showToast(copied ? '加冕结果链接已复制，快去分享吧' : `请复制链接分享：${shareUrl}`);
      });
    }
  }

  /* ==================== 顶部评选阶段徽记刷新 ==================== */
  function updateCountdown() {
    const timerEl = document.getElementById('countdownTimer');
    const divEl = document.getElementById('heroFinaleDivider');
    if (!timerEl) return;

    if (!timerEl.dataset.finaleClickBound) {
      timerEl.dataset.finaleClickBound = '1';
      timerEl.addEventListener('click', () => {
        if (state.stage === 'finale') openFinaleSettlementOverlay();
      });
    }

    if (state.stage === 'finale') {
      const { winner } = getFinaleTopThree();
      timerEl.textContent = winner
        ? `👑 ${winner.name} (${winner.activeDisplayScore.toFixed(2)}%) 加冕`
        : '👑 已揭晓';
      timerEl.classList.remove('hidden');
      timerEl.classList.add('is-clickable');
      if (divEl) divEl.classList.remove('hidden');
      return;
    }

    timerEl.textContent = '';
    timerEl.classList.add('hidden');
    timerEl.classList.remove('is-clickable');
    if (divEl) divEl.classList.add('hidden');
  }

  /* ==================== 事件监听 ==================== */
  function bindEvents() {
    const btnTheme = document.getElementById('btnToggleTheme');
    if (btnTheme) {
      btnTheme.addEventListener('click', () => {
        state.theme = state.theme === 'dark' ? 'light' : 'dark';
        persistState();
        applyTheme();
        showToast(state.theme === 'dark' ? '已切换至：夜间模式 (#131313)' : '已切换至：日间模式 (#F2F2F6)');
      });
    }

    const devDrawer = document.getElementById('devDrawer');
    const btnToggleDev = document.getElementById('btnToggleDevPanel');
    const btnCloseDev = document.getElementById('btnCloseDevPanel');
    if (btnToggleDev && devDrawer) {
      btnToggleDev.addEventListener('click', () => {
        devDrawer.classList.toggle('hidden');
      });
    }
    if (btnCloseDev && devDrawer) {
      btnCloseDev.addEventListener('click', () => {
        devDrawer.classList.add('hidden');
      });
    }

    if (IS_PROD_VIEW && typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq && typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', (ev) => {
          state.theme = ev.matches ? 'dark' : 'light';
          applyTheme();
        });
      }
    }

    document.getElementById('pageNavTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-page]');
      if (!btn) return;
      switchPage(btn.dataset.page, true);
    });

    const btnStageVoting = document.getElementById('btnStageVoting');
    if (btnStageVoting) {
      btnStageVoting.addEventListener('click', () => {
        state.stage = 'voting';
        closeFinaleSettlementOverlay();
        persistState();
        renderAll();
        updateCountdown();
        showToast('已切换至：投票进行中（50%球迷+25%官方+25%D站实时计榜）');
      });
    }

    const btnStageFinale = document.getElementById('btnStageFinale');
    if (btnStageFinale) {
      btnStageFinale.addEventListener('click', () => {
        state.stage = 'finale';
        persistState();
        renderAll();
        updateCountdown();
        openFinaleSettlementOverlay();
      });
    }

    document.querySelectorAll('.env-seg .dp-seg-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.env = btn.dataset.env;
        renderHeaderAndBadges();
        const names = {
          app_logged: '懂球帝App已登录态',
          app_guest: 'App未登录态',
          wechat: '微信外链环境'
        };
        showToast(`环境模拟：${names[state.env]}`);
      });
    });

    const btnResetVotes = document.getElementById('btnResetVotes');
    if (btnResetVotes) {
      btnResetVotes.addEventListener('click', async () => {
        if (window.location.protocol !== 'file:') {
          try {
            const resp = await fetch(resolveApiUrl('/api/dev-reset-my-votes'), {
              method: 'POST',
              headers: buildVoteApiHeaders()
            });
            const json = await resp.json().catch(() => null);
            if (resp.ok && json && json.code === 0 && json.data) {
              state.selectedCart = [];
              applyServerVotePayload(json.data);
              showToast('服务端当前测试账号的 3 张选票已重置');
              return;
            }
          } catch (e) {
            // ignore
          }
        }
        state.votedIds = [];
        state.selectedCart = [];
        persistState();
        renderAll();
        showToast('当前账号 3 张选票状态已重置');
      });
    }

    const btnUserChip = document.getElementById('btnUserBindChip');
    if (btnUserChip) {
      btnUserChip.addEventListener('click', () => {
        if (state.dqdUser.isLogged) {
          const who = state.dqdUser.username
            ? `@${state.dqdUser.username}`
            : `UID:${state.dqdUser.uid}`;
          showToast(`已绑定懂球帝账号 ${who}（每账号限投一次）`);
          return;
        }
        if (hasNativeDqdContainer() || (!IS_PROD_VIEW && state.env === 'app_guest')) {
          triggerNativeDqdLogin(true);
          return;
        }
        openEnvInterceptModal('wechat');
      });
    }

    document.getElementById('btnOpenRules').addEventListener('click', openRulesModal);
    document.getElementById('btnTopShare').addEventListener('click', openDefaultPoster);
    document.getElementById('btnSubmitBallot').addEventListener('click', handleBallotSubmitClick);
    const btnGoComment = document.getElementById('btnGoArticleComment');
    if (btnGoComment) {
      btnGoComment.addEventListener('click', handleJumpToArticleComments);
    }

    document.getElementById('positionFilters').addEventListener('click', (e) => {
      const btn = e.target.closest('.dp-chip');
      if (!btn) return;
      state.posFilter = btn.dataset.pos;
      renderCandidateGrid();
    });

    const candGridEl = document.getElementById('candidateGrid');
    const prewarmCardOnTouch = (e) => {
      const stageEl = e.target && e.target.closest && e.target.closest('.dp-pcard-stage');
      const cardEl = stageEl && stageEl.closest('[data-card-id]');
      if (cardEl && cardEl.dataset.cardId) {
        preloadPlayerHdCard(cardEl.dataset.cardId);
      }
    };
    candGridEl.addEventListener('pointerdown', prewarmCardOnTouch, { passive: true });
    candGridEl.addEventListener('touchstart', prewarmCardOnTouch, { passive: true });

    candGridEl.addEventListener('click', (e) => {
      const voteBtn = e.target.closest('[data-vote-btn]');
      if (voteBtn) {
        togglePickCandidate(voteBtn.dataset.voteBtn);
        return;
      }
      const cardEl = e.target.closest('[data-card-id]');
      if (!cardEl || !cardEl.dataset.cardId) return;
      // 仅点击上方球员卡图片区域 (.dp-pcard-stage) 展示图片；点击卡片其余非【+选TA】区域一律展示【全年数据及荣誉】栏
      if (e.target.closest('.dp-pcard-stage')) {
        openPlayerCardPreviewModal(cardEl.dataset.cardId);
      } else {
        openPlayerHonorsModal(cardEl.dataset.cardId);
      }
    });

    document.getElementById('dockSlots').addEventListener('click', (e) => {
      const rmEl = e.target.closest('[data-remove-id]');
      if (rmEl) {
        togglePickCandidate(rmEl.dataset.removeId);
      }
    });

    document.getElementById('leaderboardTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.dp-seg-item');
      if (!btn) return;
      state.leaderboardTab = btn.dataset.tab;
      renderLeaderboard();
    });

    const btnCompareEl = document.getElementById('btnCompare');
    if (btnCompareEl) btnCompareEl.addEventListener('click', () => {
      const [leader, runnerUp] = getSortedByCurrentTab();
      if (leader && runnerUp) open1v1CompareModal(leader.id, runnerUp.id);
    });

    document.getElementById('pageRank').addEventListener('click', (e) => {
      const avaBtn = e.target.closest('[data-compare-ava]');
      if (avaBtn && avaBtn.dataset.compareAva) {
        open1v1CompareModal(avaBtn.dataset.compareAva);
      }
    });

    document.getElementById('btnCloseModal').addEventListener('click', closeModal);
    modalBackdrop.addEventListener('click', (e) => {
      if (e.target === modalBackdrop) closeModal();
    });
  }

  /* ==================== 三首 BGM 随机首曲 + 全曲库循环播放器（右上角纯旋转音符开关） ==================== */
  function initBgmPlayer() {
    const btn = document.getElementById('btnToggleBgm');
    if (!btn) return;

    const rawList = (Array.isArray(DATA.bgmPlaylist) ? DATA.bgmPlaylist : []).filter(
      (item) => item && typeof item.src === 'string' && item.src.trim() !== ''
    );

    // 每次进入页面使用真随机数打乱播放队列，确保每位用户每次点进来的第一首 BGM 随机不固定，随后三首循环连播
    function randomInt(maxExclusive) {
      if (maxExclusive <= 1) return 0;
      if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        const arr = new Uint32Array(1);
        window.crypto.getRandomValues(arr);
        return arr[0] % maxExclusive;
      }
      return Math.floor(Math.random() * maxExclusive);
    }

    const sessionPlaylist = rawList.slice();
    for (let i = sessionPlaylist.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1);
      const tmp = sessionPlaylist[i];
      sessionPlaylist[i] = sessionPlaylist[j];
      sessionPlaylist[j] = tmp;
    }

    const getPlaylist = () => sessionPlaylist;

    const audio = new Audio();
    audio.preload = 'auto';
    audio.loop = false;
    audio.setAttribute('playsinline', 'true');
    audio.setAttribute('webkit-playsinline', 'true');

    // 44字节极小静音 WAV，用于在移动端首次触屏瞬间同步解锁 iOS/微信 Audio 权限，确保后台 Blob 缓冲完成后自动流畅起播
    const SILENT_UNLOCK_WAV =
      'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

    let trackIdx = 0;
    let isPlaying = false;
    let playPending = false;
    let userMuted = false;
    let gestureUnlocked = false;
    let wantPlayWhenBuffered = true;
    let resumeOnVisible = false;
    let consecutiveErrors = 0;

    // 内存 Blob 预缓冲池：整首歌完整拉入手机内存后再交给 <audio> 播放，100% 根除国内 5G 网络抖动导致的边下边播卡顿
    const trackBlobCache = new Map();
    const trackFetchPromises = new Map();

    function syncBgmBtnUI() {
      btn.classList.toggle('is-playing', isPlaying);
      btn.setAttribute('aria-pressed', isPlaying ? 'true' : 'false');
    }

    async function fetchTrackBlobUrl(index) {
      if (window.location.protocol === 'file:') {
        const l0 = getPlaylist();
        const it0 = l0.length ? l0[((index % l0.length) + l0.length) % l0.length] : null;
        return (it0 && (it0.src || it0.fallbackSrc)) || '';
      }
      const list = getPlaylist();
      if (!list.length) return '';
      const normIdx = ((index % list.length) + list.length) % list.length;
      const item = list[normIdx];
      if (!item) return '';
      if (trackBlobCache.has(item.id)) {
        return trackBlobCache.get(item.id);
      }
      if (trackFetchPromises.has(item.id)) {
        return trackFetchPromises.get(item.id);
      }

      const urls = [item.src, item.fallbackSrc].filter(Boolean);
      const p = (async () => {
        for (const u of urls) {
          try {
            const resp = await fetch(u, { cache: 'force-cache' });
            if (!resp.ok) continue;
            const buf = await resp.arrayBuffer();
            if (buf && buf.byteLength > 4096) {
              const blobUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/mp4' }));
              trackBlobCache.set(item.id, blobUrl);
              return blobUrl;
            }
          } catch (_) {
            // 自动尝试备用源
          }
        }
        return '';
      })().finally(() => {
        trackFetchPromises.delete(item.id);
      });

      trackFetchPromises.set(item.id, p);
      return p;
    }

    function prefetchNextTrackInIdle(currentIdx) {
      const list = getPlaylist();
      if (list.length <= 1) return;
      const nextIdx = (currentIdx + 1) % list.length;
      setTimeout(() => {
        if (!userMuted) {
          fetchTrackBlobUrl(nextIdx);
        }
      }, 1500);
    }

    async function playTrackAtIndex(index) {
      const list = getPlaylist();
      if (!list.length || userMuted) return false;
      if (playPending) return false;
      trackIdx = ((index % list.length) + list.length) % list.length;
      const item = list[trackIdx];

      playPending = true;
      try {
        const blobUrl = await fetchTrackBlobUrl(trackIdx);
        if (userMuted) return false;
        const finalSrc = blobUrl || item.fallbackSrc || item.src;
        if (!finalSrc) return false;

        if (audio.getAttribute('data-track-id') !== item.id || audio.src !== finalSrc) {
          audio.src = finalSrc;
          audio.setAttribute('data-track-id', item.id);
        }
        await audio.play();
        consecutiveErrors = 0;
        isPlaying = true;
        wantPlayWhenBuffered = false;
        syncBgmBtnUI();
        prefetchNextTrackInIdle(trackIdx);
        return true;
      } catch (err) {
        isPlaying = !audio.paused && audio.getAttribute('data-track-id') === item.id;
        syncBgmBtnUI();
        return isPlaying;
      } finally {
        playPending = false;
      }
    }

    function playCurrentTrack() {
      return playTrackAtIndex(trackIdx);
    }

    function playNextTrack() {
      const list = getPlaylist();
      if (!list.length || userMuted) return;
      playTrackAtIndex(trackIdx + 1);
    }

    audio.addEventListener('ended', () => {
      if (audio.getAttribute('data-track-id')) {
        playNextTrack();
      }
    });

    audio.addEventListener('play', () => {
      if (audio.getAttribute('data-track-id')) {
        isPlaying = true;
        syncBgmBtnUI();
      }
    });

    audio.addEventListener('pause', () => {
      if (audio.ended && !userMuted) return;
      isPlaying = false;
      syncBgmBtnUI();
    });

    audio.addEventListener('error', () => {
      const list = getPlaylist();
      if (!list.length || userMuted || !audio.getAttribute('data-track-id')) return;
      consecutiveErrors += 1;
      if (consecutiveErrors < list.length) {
        playNextTrack();
      }
    });

    function unlockAudioOnGestureSync() {
      if (gestureUnlocked) return;
      gestureUnlocked = true;
      const item = getPlaylist()[trackIdx];
      // 若首曲 Blob 已在内存中就绪，直接同步起播；否则先用 44B 静音帧同步解锁 WebKit Audio 权限，待缓冲完即刻无卡顿起播
      if (item && trackBlobCache.has(item.id)) {
        playCurrentTrack();
        return;
      }
      if (!audio.getAttribute('data-track-id')) {
        try {
          audio.src = SILENT_UNLOCK_WAV;
          const p = audio.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      }
      wantPlayWhenBuffered = true;
      playCurrentTrack();
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const list = getPlaylist();
      if (!list.length) {
        showToast('BGM 音频待接入');
        return;
      }
      if (isPlaying || (!audio.paused && audio.getAttribute('data-track-id'))) {
        userMuted = true;
        wantPlayWhenBuffered = false;
        audio.pause();
        isPlaying = false;
        syncBgmBtnUI();
      } else {
        userMuted = false;
        if (!gestureUnlocked) {
          unlockAudioOnGestureSync();
        } else {
          playCurrentTrack();
        }
      }
    });

    // 移动端 WebView / Safari / 微信首次触摸同步解锁音频权限
    const unlockEvents = ['touchstart', 'touchend', 'pointerdown', 'click'];
    function handleFirstGestureUnlock(e) {
      if (e && e.target && btn.contains(e.target)) return;
      removeUnlockListeners();
      if (userMuted || isPlaying) return;
      if (!getPlaylist().length) return;
      unlockAudioOnGestureSync();
    }
    function removeUnlockListeners() {
      unlockEvents.forEach((evt) => document.removeEventListener(evt, handleFirstGestureUnlock, true));
    }
    unlockEvents.forEach((evt) =>
      document.addEventListener(evt, handleFirstGestureUnlock, { capture: true, passive: true })
    );

    document.addEventListener('WeixinJSBridgeReady', () => {
      if (!userMuted && !isPlaying && getPlaylist().length) {
        playCurrentTrack();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (isPlaying) {
          resumeOnVisible = true;
          audio.pause();
        }
      } else if (resumeOnVisible && !userMuted) {
        resumeOnVisible = false;
        playCurrentTrack();
      }
    });

    syncBgmBtnUI();
    if (getPlaylist().length) {
      // 等首屏单流图包加载完成后（或最多 1.8 秒后）在后台静默将首曲拉入内存 Blob，绝不与首屏抢带宽，拉完后零卡顿起播
      let bgmBooted = false;
      const bootBgmPrefetch = () => {
        if (bgmBooted) return;
        bgmBooted = true;
        setTimeout(() => {
          if (!userMuted) {
            fetchTrackBlobUrl(0).then((blobUrl) => {
              if (blobUrl && !userMuted && !isPlaying && wantPlayWhenBuffered) {
                playCurrentTrack();
              }
            });
          }
        }, 400);
      };
      window.addEventListener('mvp:fast-imgs', bootBgmPrefetch, { once: true });
      setTimeout(bootBgmPrefetch, 2200);
    }
  }

  bindEvents();
  initBgmPlayer();
  scheduleIdleHdCardsPrewarm();
  initDqdClientAuth();
  persistState();
  renderAll();
  updateCountdown();

  // 启动服务端真实票数同步（在 github.io 上先秒拉最新隧道地址规避 10 分钟静态缓存）+ 5秒高频实时轮询
  const initialFinaleFallbackTimer = setTimeout(() => {
    if (state.stage === 'finale') {
      maybeAutoOpenFinaleOverlay();
    }
  }, 750);
  refreshLiveApiBaseFromRepo().finally(() => {
    syncVoteStateFromServer().finally(() => {
      clearTimeout(initialFinaleFallbackTimer);
      if (state.stage === 'finale') {
        maybeAutoOpenFinaleOverlay();
      }
    });
  });
  setInterval(() => {
    if (!document.hidden) {
      syncVoteStateFromServer();
    }
  }, 5000);

  // 自动抓取绑定的跳转文章评论区内容，并每 8 秒持续检测新评论（无论初始带入还是后台动态绑定 articleId 均实时生效）
  fetchJumpArticleComments();
  setInterval(() => {
    if (!document.hidden) {
      fetchJumpArticleComments();
    }
  }, 8000);
})();
