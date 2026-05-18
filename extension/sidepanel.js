import { ZStackClient } from './lib/zstack.js';
import { ICONS } from './icons.js';
import { LLMEngine } from './lib/llm.js';
import { MCPClient } from './lib/mcp-client.js';
import { applyI18n, getLocale, setLocale, t } from './lib/i18n.js';

const zstack = new ZStackClient();
const llm = new LLMEngine();
const mcpClient = new MCPClient();
let sessionUsage = { prompt: 0, completion: 0, total: 0, estimated: false };

// Markdown renderer
const md = typeof marked !== 'undefined' ? marked : null;
if (md) md.setOptions({ breaks: true, gfm: true });

function stripThinkTags(text) {
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<thought>[\s\S]*?<\/thought>/gi, '');
  text = text.replace(/<think>[\s\S]*$/gi, '').replace(/<thought>[\s\S]*$/gi, '');
  return text.trim();
}

function renderMarkdown(text) {
  if (!text) return '';
  text = stripThinkTags(text);
  if (!text) return '';
  if (md) {
    const raw = md.parse(text);
    return typeof DOMPurify !== 'undefined'
      ? DOMPurify.sanitize(raw, { ADD_TAGS: ['table','thead','tbody','tr','th','td'] })
      : raw;
  }
  return escapeHtml(text);
}

function addCodeCopyButtons(container) {
  container.querySelectorAll('pre').forEach(pre => {
    if (pre.parentElement?.classList.contains('code-block-wrapper')) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'code-block-wrapper';
    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.appendChild(pre);
    const btn = document.createElement('button');
    btn.className = 'code-copy-btn';
    btn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>';
    btn.addEventListener('click', () => {
      navigator.clipboard.writeText(pre.textContent).then(() => {
        btn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>';
        setTimeout(() => btn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>', 1500);
      });
    });
    wrapper.insertBefore(btn, pre);
  });
}

// DOM elements
const chatArea = document.getElementById('chat-area');
const input = document.getElementById('input');
const btnSend = document.getElementById('btn-send');
const btnSettings = document.getElementById('btn-settings');
const btnClear = document.getElementById('btn-clear');
const btnConnect = document.getElementById('btn-connect');
const btnSaveLLM = document.getElementById('btn-save-llm');
const settingsPanel = document.getElementById('settings-panel');
const statusBar = document.getElementById('status-bar');
const statusText = document.getElementById('status-text');
const statusModel = document.getElementById('status-model');
const btnScrollBottom = document.getElementById('btn-scroll-bottom');
const btnStop = document.getElementById('btn-stop');

let isProcessing = false;
let queryMode = 'compact';
let chatHistory = [];
let lastFailedMsg = null;
let responseStartTime = 0;
let environments = [];  // 环境列表
let currentEnvId = null;  // 当前选中环境 ID
let currentUsage = null;  // 当前任务的 token 消耗
sessionUsage = { prompt: 0, completion: 0, total: 0, estimated: false };  // 会话累计 token 消耗
let currentLocale = getLocale();

const CHECK_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>';
const SETTINGS_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M19.14 12.94c.04-.31.06-.63.06-.94 0-.31-.02-.63-.06-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/></svg>';

// 应用主题
function applyTheme(theme) {
  if (theme === 'system') {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', theme);
  }
}

function applyLanguage({ rebuildWelcome = true } = {}) {
  setLocale(currentLocale);
  applyI18n();
  const languageSelect = document.getElementById('language-select');
  if (languageSelect) languageSelect.value = currentLocale;
  updateModeButton();
  updateModelPlaceholder();
  renderEnvSelector();
  configureLLM();

  if (rebuildWelcome && chatArea?.querySelector('.welcome-msg')) {
    chatArea.innerHTML = buildWelcomeHTML();
    bindQuickButtons();
    checkSetupGuide();
  }
}

// --- Init ---
async function init() {
  try {
    await loadSettings();
    setupEventListeners();
    setupEnvEventListeners();
    setupMCPEventListeners();
    // Render SVG icons for import/export buttons
    document.getElementById('icon-export').innerHTML = ICONS.download || '';
    document.getElementById('icon-import').innerHTML = ICONS.upload || '';
    await loadChatHistory();
    chrome.runtime.sendMessage({ type: 'GET_DETECTED_ENDPOINT' }, (res) => {
      if (res?.endpoint && !document.getElementById('zstack-endpoint').value) {
        document.getElementById('zstack-endpoint').value = res.endpoint;
      }
    });
  } catch (e) {
    console.error('Init error:', e);
  }
}

async function loadSettings() {
  const data = await chrome.storage.local.get([
    'zstackEndpoint', 'zstackAccount', 'zstackPassword',
    'llmProvider', 'llmBaseUrl', 'llmApiKey', 'llmModel',
    'initialized', 'queryMode',
    'environments', 'currentEnvId',
    'themeColor',
    'language',
    'mcpEnabled', 'mcpServerUrl'
  ]);

  currentLocale = data.language || 'zh-CN';
  setLocale(currentLocale);
  applyI18n();
  const languageSelect = document.getElementById('language-select');
  if (languageSelect) languageSelect.value = currentLocale;

  // 加载主题
  const theme = data.themeColor || 'system';
  applyTheme(theme);
  const themeSelect = document.getElementById('theme-color');
  if (themeSelect) themeSelect.value = theme;

  // 从存储加载环境列表
  environments = data.environments || [];
  currentEnvId = data.currentEnvId !== undefined ? data.currentEnvId : null;
  renderEnvSelector();


  // 如果有选中的环境，从环境加载配置；否则从全局配置加载
  const env = (data.currentEnvId !== undefined && data.currentEnvId !== null) ? environments[currentEnvId] : null;
  const zstackEndpoint = env?.endpoint || data.zstackEndpoint || '';
  const zstackAccount = env?.account || data.zstackAccount || 'admin';
  const zstackPassword = env?.password || data.zstackPassword || '';

  if (!data.initialized) {
    await chrome.storage.local.set({
      initialized: true,
      llmProvider: 'openai',
      llmBaseUrl: '',
      llmApiKey: '',
      llmModel: '',
      queryMode: 'compact',
      themeColor: 'system',
      language: currentLocale
    });
    data.llmProvider = 'openai';
    data.llmBaseUrl = '';
    data.llmApiKey = '';
    data.llmModel = '';
    data.themeColor = 'system';
    data.language = currentLocale;
    // First time: show settings panel to guide user
    settingsPanel.classList.remove('hidden');
    // Switch to LLM tab
    setTimeout(() => {
      document.querySelectorAll('.settings-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.settings-content').forEach(c => c.classList.add('hidden'));
      const llmTab = document.querySelector('.settings-tab[data-tab="llm"]');
      if (llmTab) llmTab.classList.add('active');
      const llmContent = document.getElementById('tab-llm');
      if (llmContent) llmContent.classList.remove('hidden');
    }, 100);
  }

  // 填充表单（优先从环境加载，否则用全局配置）
  if (zstackEndpoint) document.getElementById('zstack-endpoint').value = zstackEndpoint;
  if (zstackAccount) document.getElementById('zstack-account').value = zstackAccount;
  if (zstackPassword) document.getElementById('zstack-password').value = zstackPassword;
  
  // 填充环境名称（如果有选中环境）
  if (env?.name) document.getElementById('env-name').value = env.name;
  if (env?.platform) document.getElementById('platform-type').value = env.platform;
  if (data.llmProvider) document.getElementById('llm-provider').value = data.llmProvider;
  if (data.llmBaseUrl) document.getElementById('llm-baseurl').value = data.llmBaseUrl;
  if (data.llmApiKey) document.getElementById('llm-apikey').value = data.llmApiKey;
  if (data.llmModel) document.getElementById('llm-model').value = data.llmModel;

  queryMode = data.queryMode || 'compact';
  updateModeButton();
  updateModelPlaceholder();

  if (zstackEndpoint && zstackPassword) {
    try { await connectZStack(); } catch (e) { console.error('Auto-connect failed:', e); }
  }
  if (data.llmApiKey) configureLLM();

  // MCP settings
  const mcpEnabled = data.mcpEnabled || false;
  const mcpServerUrl = data.mcpServerUrl || 'http://localhost:8000';
  const mcpEnabledEl = document.getElementById('mcp-enabled');
  const mcpUrlEl = document.getElementById('mcp-server-url');
  if (mcpEnabledEl) mcpEnabledEl.checked = mcpEnabled;
  if (mcpUrlEl) mcpUrlEl.value = mcpServerUrl;
  applyMcpState(mcpEnabled, mcpServerUrl);

  // Show setup guide if not configured
  checkSetupGuide();
}

function checkSetupGuide() {
  const apiKey = document.getElementById('llm-apikey').value.trim();
  const endpoint = document.getElementById('zstack-endpoint').value.trim();
  const guideEl = document.getElementById('setup-guide');
  if (guideEl) {
    if (!apiKey || !endpoint) {
      guideEl.classList.remove('hidden');
    } else {
      guideEl.classList.add('hidden');
    }
  }
}

function setupEventListeners() {
  btnSettings.addEventListener('click', () => settingsPanel.classList.toggle('hidden'));
  btnClear.addEventListener('click', clearChat);
  btnConnect.addEventListener('click', connectZStack);
  btnSaveLLM.addEventListener('click', saveLLMSettings);

  document.getElementById('btn-save-theme').addEventListener('click', async () => {
    const theme = document.getElementById('theme-color').value;
    currentLocale = document.getElementById('language-select')?.value || currentLocale;
    await chrome.storage.local.set({ themeColor: theme, language: currentLocale });
    applyTheme(theme);
    applyLanguage();
    showMessage(`${CHECK_ICON} ${t('settings.themeSaved')}`);
    settingsPanel.classList.add('hidden');
  });

  // 导出配置
  document.getElementById('btn-export-config').addEventListener('click', async () => {
    const password = prompt(t('config.export.passwordPrompt'));
    if (!password) return;
    if (password.length < 4) {
      showError(t('config.export.passwordTooShort'));
      return;
    }
    const data = await chrome.storage.local.get([
      'llmProvider', 'llmBaseUrl', 'llmApiKey', 'llmModel',
      'environments', 'currentEnvId', 'themeColor', 'queryMode',
      'mcpEnabled', 'mcpServerUrl'
    ]);
    // 敏感信息使用 AES-GCM 加密
    const sensitiveData = {
      llmApiKey: data.llmApiKey || '',
      environments: (data.environments || []).map(e => ({
        name: e.name,
        platform: e.platform,
        endpoint: e.endpoint,
        account: e.account,
        password: e.password || ''
      }))
    };
    const encrypted = await encryptConfig(sensitiveData, password);
    const config = {
      version: '1.3',
      encryption: 'aes-256-gcm',
      exportTime: new Date().toISOString(),
      _encrypted: encrypted,
      // 非敏感配置
      llmProvider: data.llmProvider,
      llmBaseUrl: data.llmBaseUrl,
      llmModel: data.llmModel,
      currentEnvId: data.currentEnvId,
      themeColor: data.themeColor || 'system',
      language: currentLocale,
      queryMode: data.queryMode || 'compact',
      mcpEnabled: data.mcpEnabled || false,
      mcpServerUrl: data.mcpServerUrl || ''
    };
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zstack-ai-config-${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showMessage(`${CHECK_ICON} ${t('config.export.success')}`);
  });

  // 导入配置
  document.getElementById('btn-import-config').addEventListener('click', () => {
    document.getElementById('import-file').click();
  });

  document.getElementById('import-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const config = JSON.parse(text);
      if (!config.version) {
        showError(t('config.import.invalid'));
        return;
      }
      // 解密敏感信息
      let decrypted = null;
      if (config._encrypted) {
        if (config.encryption === 'aes-256-gcm') {
          // v1.3+ AES-GCM 加密，需要密码
          const password = prompt(t('config.import.passwordPrompt'));
          if (!password) return;
          decrypted = await decryptConfig(config._encrypted, password);
          if (!decrypted) {
            showError(t('config.import.badPassword'));
            e.target.value = '';
            return;
          }
        } else {
          // v1.2 旧版 XOR 加密，向后兼容
          decrypted = legacyDecryptConfig(config._encrypted);
        }
      }
      const settings = {
        llmProvider: config.llmProvider,
        llmBaseUrl: config.llmBaseUrl,
        llmApiKey: decrypted?.llmApiKey || '',
        llmModel: config.llmModel,
        environments: decrypted?.environments || [],
        currentEnvId: config.currentEnvId,
        themeColor: config.themeColor,
        language: config.language || currentLocale,
        queryMode: config.queryMode,
        mcpEnabled: config.mcpEnabled || false,
        mcpServerUrl: config.mcpServerUrl || ''
      };
      await chrome.storage.local.set(settings);
      // 重新加载
      await loadSettings();
      showMessage(`${CHECK_ICON} ${t('config.import.success')}`);
    } catch (err) {
      showError(t('config.import.failed', { message: err.message }));
    }
    e.target.value = '';
  });

  document.getElementById('btn-export').addEventListener('click', exportConversation);

  // Stop button
  if (btnStop) {
    btnStop.addEventListener('click', () => {
      llm.abort();
      setStopButtonVisible(false);
      isProcessing = false;
      input.disabled = false;
      input.classList.remove('input-disabled');
      btnSend.disabled = !input.value.trim();
    });
  }

  // Settings tabs
  document.querySelectorAll('.settings-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.settings-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.settings-content').forEach(c => c.classList.add('hidden'));
      tab.classList.add('active');
      document.getElementById(`tab-${tab.dataset.tab}`).classList.remove('hidden');
    });
  });

  // Mode toggle
  const btnMode = document.getElementById('btn-mode');
  const modeTooltip = document.getElementById('mode-tooltip');
  btnMode.addEventListener('click', async () => {
    queryMode = queryMode === 'compact' ? 'full' : 'compact';
    await chrome.storage.local.set({ queryMode });
    updateModeButton();
    configureLLM();
  });
  btnMode.addEventListener('mouseenter', () => modeTooltip.classList.remove('hidden'));
  btnMode.addEventListener('mouseleave', () => modeTooltip.classList.add('hidden'));

  document.getElementById('llm-provider').addEventListener('change', updateModelPlaceholder);

  document.getElementById('llm-model-select').addEventListener('change', () => {
    const sel = document.getElementById('llm-model-select');
    const inp = document.getElementById('llm-model');
    if (sel.value === '__custom__') {
      inp.style.display = '';
      inp.value = '';
      inp.focus();
    } else {
      inp.style.display = 'none';
      inp.value = sel.value;
    }
  });

  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 120) + 'px';
    btnSend.disabled = !input.value.trim() || isProcessing;
  });

  let isComposing = false;
  input.addEventListener('compositionstart', () => { isComposing = true; });
  input.addEventListener('compositionend', () => { isComposing = false; });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !isComposing && !e.isComposing) {
      e.preventDefault();
      if (!btnSend.disabled) sendMessage();
    }
  });

  btnSend.addEventListener('click', sendMessage);

  // Scroll to bottom button
  chatArea.addEventListener('scroll', () => {
    const atBottom = chatArea.scrollHeight - chatArea.scrollTop - chatArea.clientHeight < 80;
    btnScrollBottom.classList.toggle('hidden', atBottom);
  });
  btnScrollBottom.addEventListener('click', scrollToBottom);

  bindQuickButtons();
}

function clearChat() {
  llm.clearHistory();
  chatHistory = [];
  currentUsage = null;
  sessionUsage = { prompt: 0, completion: 0, total: 0, estimated: false };
  chrome.storage.local.remove('chatHistory');
  chatArea.innerHTML = buildWelcomeHTML();
  bindQuickButtons();
  checkSetupGuide();
}

function buildWelcomeHTML() {
  const apiKey = document.getElementById('llm-apikey')?.value?.trim();
  const endpoint = document.getElementById('zstack-endpoint')?.value?.trim();
  const needsSetup = !apiKey || !endpoint;

  let guideHTML = '';
  if (needsSetup) {
    guideHTML = `
      <div id="setup-guide" class="setup-guide">
        <div class="setup-guide-icon"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M19.14 12.94c.04-.31.06-.63.06-.94 0-.31-.02-.63-.06-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/></svg></div>
        <div class="setup-guide-text">
          <p>${t('welcome.setup.title')}</p>
          <ol>
            ${!endpoint ? `<li>${t('welcome.setup.endpoint')}</li>` : ''}
            ${!apiKey ? `<li>${t('welcome.setup.apiKey')}</li>` : ''}
          </ol>
          <p>${t('welcome.setup.openSettings', { icon: SETTINGS_ICON })}</p>
        </div>
      </div>`;
  } else {
    guideHTML = '<div id="setup-guide" class="setup-guide hidden"></div>';
  }

  return `
    <div class="welcome-msg">
      <div class="welcome-icon"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M7 14l5-5 5 5z"/></svg></div>
      <h2>${t('welcome.title')}</h2>
      <p class="welcome-sub">${t('welcome.subtitle')}</p>
      ${guideHTML}
      <div class="welcome-features">
        <div class="feature-item"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z"/></svg> ${t('welcome.feature.status')}</div>
        <div class="feature-item"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M7 14l5-5 5 5z"/></svg> ${t('welcome.feature.vm')}</div>
        <div class="feature-item"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg> ${t('welcome.feature.zql')}</div>
        <div class="feature-item"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z"/></svg> ${t('welcome.feature.export')}</div>
      </div>
      <div class="quick-actions">
        <button class="quick-btn" data-msg="${t('welcome.quick.vm.msg')}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z"/></svg> ${t('welcome.quick.vm')}</button>
        <button class="quick-btn" data-msg="${t('welcome.quick.host.msg')}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M20 18c1.1 0 1.99-.9 1.99-2L22 6c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2H0v2h24v-2h-4zM4 6h16v10H4V6z"/></svg> ${t('welcome.quick.host')}</button>
        <button class="quick-btn" data-msg="${t('welcome.quick.image.msg')}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"/></svg> ${t('welcome.quick.image')}</button>
        <button class="quick-btn" data-msg="${t('welcome.quick.network.msg')}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"/></svg> ${t('welcome.quick.network')}</button>
        <button class="quick-btn" data-msg="${t('welcome.quick.storage.msg')}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M2 20h20v-4H2v4zm2-3h2v2H4v-2zM2 4v4h20V4H2zm4 3H4V5h2v2zm-4 7h20v-4H2v4zm2-3h2v2H4v-2z"/></svg> ${t('welcome.quick.storage')}</button>
        <button class="quick-btn" data-msg="${t('welcome.quick.lb.msg')}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M4 8h4V4H4v4zm6 12h4v-4h-4v4zm-6 0h4v-4H4v4zm0-6h4v-4H4v4zm6 0h4v-4h-4v4zm6-10v4h4V4h-4zm-6 4h4V4h-4v4zm6 6h4v-4h-4v4zm0 6h4v-4h-4v4z"/></svg> ${t('welcome.quick.lb')}</button>
      </div>
    </div>`;
}

function updateModeButton() {
  const btn = document.getElementById('btn-mode');
  if (queryMode === 'full') {
    btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z"/></svg> ${t('mode.full')}`;
    btn.classList.add('full-mode');
  } else {
    btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M7 14l5-5 5 5z"/></svg> ${t('mode.compact')}`;
    btn.classList.remove('full-mode');
  }
}

function bindQuickButtons() {
  document.querySelectorAll('.quick-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      input.value = btn.dataset.msg;
      sendMessage();
    });
  });
}

// Provider presets
const PROVIDER_MODELS = {
  openai: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'o1', 'o3-mini'],
  anthropic: ['claude-opus-4-6', 'claude-sonnet-4', 'claude-haiku-3.5'],
  glm: ['GLM-5', 'glm-4-plus', 'glm-4', 'glm-4-flash', 'glm-4-long'],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  qwen: ['qwen-max', 'qwen-plus', 'qwen-turbo'],
  minimax: ['MiniMax-M2.5', 'MiniMax-M2.5-highspeed', 'MiniMax-M2.1', 'MiniMax-M2.1-highspeed', 'MiniMax-M1', 'MiniMax-Text-01'],
  kimi: ['kimi-k2.5', 'kimi-k2-thinking', 'kimi-k2-turbo-preview', 'moonshot-v1-auto', 'moonshot-v1-128k'],
  bailian: ['qwen3-coder-plus']
};

const PROVIDER_DEFAULTS = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4',
  glm: 'glm-4-flash',
  deepseek: 'deepseek-chat',
  qwen: 'qwen-plus',
  minimax: 'MiniMax-M2.5',
  kimi: 'kimi-k2.5',
  bailian: 'qwen3-coder-plus'
};

function updateModelPlaceholder() {
  const provider = document.getElementById('llm-provider').value;
  const modelSelect = document.getElementById('llm-model-select');
  const modelInput = document.getElementById('llm-model');
  const models = PROVIDER_MODELS[provider] || [];

  modelSelect.innerHTML = '';
  models.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    modelSelect.appendChild(opt);
  });
  const customOpt = document.createElement('option');
  customOpt.value = '__custom__';
  customOpt.textContent = t('common.custom');
  modelSelect.appendChild(customOpt);

  const currentVal = modelInput.value.trim();
  if (currentVal && models.includes(currentVal)) {
    modelSelect.value = currentVal;
    modelInput.style.display = 'none';
  } else if (currentVal) {
    modelSelect.value = '__custom__';
    modelInput.style.display = '';
  } else {
    modelSelect.value = models[0] || '__custom__';
    modelInput.value = '';
    modelInput.style.display = modelSelect.value === '__custom__' ? '' : 'none';
  }

  modelInput.placeholder = PROVIDER_DEFAULTS[provider] || t('common.modelName.placeholder');
}

// --- ZStack Connection ---
async function connectZStack() {
  const platform = document.getElementById('platform-type').value;
  const envName = document.getElementById('env-name').value || t('env.defaultName', { index: environments.length + 1 });
  const endpoint = document.getElementById('zstack-endpoint').value.trim();
  const account = document.getElementById('zstack-account').value.trim();
  const password = document.getElementById('zstack-password').value;

  if (!endpoint || !account || !password) {
    showError(t('zstack.fillConnection'));
    return;
  }

  setStatus('connecting', t('status.connecting'));

  // 请求访问目标主机的权限（optional_host_permissions）
  try {
    const origin = new URL(endpoint).origin + '/*';
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) {
      setStatus('disconnected', t('status.permissionDenied'));
      showError(t('zstack.permissionRequired'));
      return;
    }
  } catch (permErr) {
    // 权限已有或 API 不可用时忽略，继续尝试连接
    console.warn('Permission request:', permErr);
  }

  // 先尝试连接，连接成功后再保存
  try {
    zstack.configure(endpoint);
    await zstack.login(account, password);
    setStatus('connected', t('status.connected', { endpoint }));
    configureLLM();
    settingsPanel.classList.add('hidden');
    checkSetupGuide();
  } catch (e) {
    setStatus('disconnected', t('status.failed'));
    showError(t('zstack.connectionFailed', { message: e.message || e }));
    return;  // 连接失败，不保存
  }

  // 连接成功后，检测重复环境
  const existingIdx = environments.findIndex(e => e.endpoint === endpoint);
  if (existingIdx >= 0) {
    // 已有该环境，更新配置并提示
    environments[existingIdx] = { platform, name: envName, endpoint, account, password };
    currentEnvId = existingIdx;
    showMessage(`${CHECK_ICON} ${t('env.updated', { name: envName })}`);
  } else {
    // 新增环境
    environments.push({ platform, name: envName, endpoint, account, password });
    currentEnvId = environments.length - 1;
    showMessage(`${CHECK_ICON} ${t('env.saved', { name: envName })}`);
  }
  
  await chrome.storage.local.set({ 
    environments, 
    currentEnvId,
    zstackEndpoint: endpoint,
    zstackAccount: account,
    zstackPassword: password
  });
  renderEnvSelector();
  document.getElementById('env-select').value = currentEnvId;
}

function configureLLM() {
  const provider = document.getElementById('llm-provider').value;
  const baseUrl = document.getElementById('llm-baseurl').value.trim();
  const apiKey = document.getElementById('llm-apikey').value.trim();
  const modelSelect = document.getElementById('llm-model-select').value;
  const modelInput = document.getElementById('llm-model').value.trim();
  const model = (modelSelect === '__custom__' ? modelInput : modelSelect) || PROVIDER_DEFAULTS[provider];

  llm.configure({ apiKey, baseUrl, provider, model, zstackClient: zstack, queryMode, mcpClient, locale: currentLocale });

  if (statusModel) statusModel.textContent = model ? `· ${model}` : '';
}

async function saveLLMSettings() {
  const provider = document.getElementById('llm-provider').value;
  const baseUrl = document.getElementById('llm-baseurl').value.trim();
  const apiKey = document.getElementById('llm-apikey').value.trim();
  const modelSelect = document.getElementById('llm-model-select').value;
  const modelInput = document.getElementById('llm-model').value.trim();
  const model = modelSelect === '__custom__' ? modelInput : modelSelect;

  await chrome.storage.local.set({ llmProvider: provider, llmBaseUrl: baseUrl, llmApiKey: apiKey, llmModel: model });
  configureLLM();
  settingsPanel.classList.add('hidden');
  checkSetupGuide();
}

// --- MCP Settings ---
function applyMcpState(enabled, url) {
  mcpClient.serverUrl = url;
  mcpClient.enabled = enabled;
  llm.configure({ mcpClient });
  const indicator = document.getElementById('mcp-indicator');
  if (indicator) {
    indicator.textContent = enabled ? 'MCP ✅' : 'MCP ❌';
    indicator.className = 'mcp-indicator ' + (enabled ? 'mcp-on' : 'mcp-off');
  }
}

function setupMCPEventListeners() {
  const btnTestMcp = document.getElementById('btn-test-mcp');
  const mcpStatus = document.getElementById('mcp-status');
  const mcpEnabledEl = document.getElementById('mcp-enabled');
  const mcpUrlEl = document.getElementById('mcp-server-url');

  mcpEnabledEl?.addEventListener('change', async () => {
    const enabled = mcpEnabledEl.checked;
    const url = mcpUrlEl.value.trim() || 'http://localhost:8000';
    await chrome.storage.local.set({ mcpEnabled: enabled, mcpServerUrl: url });
    applyMcpState(enabled, url);
    if (mcpStatus) {
      mcpStatus.textContent = enabled ? t('mcp.enabled') : t('mcp.disabled');
      mcpStatus.style.color = enabled ? 'var(--color-success, #22c55e)' : 'var(--text-secondary)';
    }
  });

  mcpUrlEl?.addEventListener('change', async () => {
    const enabled = mcpEnabledEl?.checked || false;
    const url = mcpUrlEl.value.trim() || 'http://localhost:8000';
    await chrome.storage.local.set({ mcpServerUrl: url });
    applyMcpState(enabled, url);
  });

  btnTestMcp?.addEventListener('click', async () => {
    const url = mcpUrlEl.value.trim() || 'http://localhost:8000';
    // 请求 MCP Server 主机访问权限
    try {
      const origin = new URL(url).origin + '/*';
      await chrome.permissions.request({ origins: [origin] });
    } catch { /* ignore */ }
    mcpStatus.textContent = t('mcp.testing');
    mcpStatus.style.color = '';
    const testClient = new MCPClient(url);
    const result = await testClient.testConnection();
    mcpStatus.textContent = result.message;
    mcpStatus.style.color = result.ok ? 'var(--color-success, #22c55e)' : 'var(--color-error, #ef4444)';
    if (result.ok && !mcpEnabledEl.checked) {
      mcpEnabledEl.checked = true;
      const enabled = true;
      await chrome.storage.local.set({ mcpEnabled: enabled, mcpServerUrl: url });
      applyMcpState(enabled, url);
      mcpStatus.textContent += t('mcp.autoEnabled');
    }
  });
}

function setStopButtonVisible(visible) {
  if (btnStop) {
    btnStop.classList.toggle('hidden', !visible);
  }
}

// --- Chat ---
async function sendMessage() {
  const text = input.value.trim();
  if (!text || isProcessing) return;

  if (!zstack.isLoggedIn()) {
    showError(t('zstack.connectFirst', { icon: SETTINGS_ICON }));
    return;
  }
  if (!llm.apiKey) {
    showError(t('llm.configureApiKey', { icon: SETTINGS_ICON }));
    return;
  }

  const welcome = chatArea.querySelector('.welcome-msg');
  if (welcome) welcome.remove();

  const now = new Date().toLocaleTimeString(currentLocale, { hour: '2-digit', minute: '2-digit' });
  appendMessage('user', text, now);
  chatHistory.push({ role: 'user', text, time: now });

  input.value = '';
  input.style.height = 'auto';
  // 禁用输入框和发送按钮，防止重复提交
  input.disabled = true;
  btnSend.disabled = true;
  input.classList.add('input-disabled');
  isProcessing = true;
  responseStartTime = Date.now();
  setStopButtonVisible(true);

  const typingEl = appendTyping();
  let assistantBubble = null;
  let toolIndicator = null;
  let thinkingEl = null;
  let thinkingText = '';
  let accumulatedText = '';

  try {
    const response = await llm.chat(text, (event) => {
      if (event.type === 'thinking_delta') {
        if (typingEl.parentNode) typingEl.remove();
        thinkingText += event.text;
        if (!thinkingEl) {
          thinkingEl = document.createElement('div');
          thinkingEl.className = 'message assistant';
          thinkingEl.innerHTML = `<div class="message-bubble thinking-bubble">
            <details class="thinking-block" open>
              <summary><span class="thinking-icon"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 17h-2v-2h2v2zm2.07-7.75l-.9.92C13.45 12.9 13 13.5 13 15h-2v-.5c0-1.1.45-2.1 1.17-2.83l1.24-1.26c.37-.36.59-.86.59-1.41 0-1.1-.9-2-2-2s-2 .9-2 2H8c0-2.21 1.79-4 4-4s4 1.79 4 4c0 .88-.36 1.68-.93 2.25z"/></svg></span> ${t('thinking.inProgress')}</summary>
              <div class="thinking-content"></div>
            </details>
          </div>`;
          chatArea.appendChild(thinkingEl);
        }
        const contentEl = thinkingEl.querySelector('.thinking-content');
        contentEl.textContent = thinkingText;
        scrollToBottom();
      }
      if (event.type === 'text_delta') {
        if (typingEl.parentNode) typingEl.remove();
        if (toolIndicator?.parentNode) toolIndicator.remove();
        // 收到正文后，折叠思考过程
        if (thinkingEl) {
          const details = thinkingEl.querySelector('details');
          if (details) {
            details.removeAttribute('open');
            details.querySelector('summary').innerHTML = `<span class="thinking-icon"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 17h-2v-2h2v2zm2.07-7.75l-.9.92C13.45 12.9 13 13.5 13 15h-2v-.5c0-1.1.45-2.1 1.17-2.83l1.24-1.26c.37-.36.59-.86.59-1.41 0-1.1-.9-2-2-2s-2 .9-2 2H8c0-2.21 1.79-4 4-4s4 1.79 4 4c0 .88-.36 1.68-.93 2.25z"/></svg></span> ${t('thinking.done')} <span class="thinking-chars">${t('thinking.chars', { count: thinkingText.length })}</span>`;
          }
          thinkingEl = null;
        }
        accumulatedText += event.text;
        if (!assistantBubble) {
          assistantBubble = appendMessage('assistant', '', now);
        }
        const bubble = assistantBubble.querySelector('.message-bubble');
        bubble.innerHTML = renderMarkdown(accumulatedText);
        // Add streaming cursor
        const cursor = document.createElement('span');
        cursor.className = 'streaming-cursor';
        bubble.appendChild(cursor);
        addCodeCopyButtons(assistantBubble);
        scrollToBottom();
      }
      if (event.type === 'text') {
        // Non-streaming fallback: full text at once
        if (typingEl.parentNode) typingEl.remove();
        if (toolIndicator?.parentNode) toolIndicator.remove();
        accumulatedText = event.text;
        if (!assistantBubble) {
          assistantBubble = appendMessage('assistant', '', now);
        }
        const bubble = assistantBubble.querySelector('.message-bubble');
        bubble.innerHTML = renderMarkdown(accumulatedText);
        addCodeCopyButtons(assistantBubble);
        scrollToBottom();
      }
      if (event.type === 'tool_start') {
        if (typingEl.parentNode) typingEl.remove();
        if (toolIndicator?.parentNode) toolIndicator.remove();
        toolIndicator = document.createElement('div');
        toolIndicator.className = 'message assistant';
        const details = event.toolDetails || event.tools.map(t => t.replace(/_/g, ' '));
        const elapsed = ((Date.now() - responseStartTime) / 1000).toFixed(0);
        const detailsHtml = details.map(d => `<div class="tool-detail-item">→ ${escapeHtml(d)}</div>`).join('');
        toolIndicator.innerHTML = `<div class="message-bubble tool-progress"><div class="tool-spinner"></div><div class="tool-details"><div class="tool-round">${t('tool.round', { round: event.round, elapsed })}</div>${detailsHtml}</div></div>`;
        chatArea.appendChild(toolIndicator);
        scrollToBottom();
      }
      if (event.type === 'usage') {
        // 保存当前任务的 token 消耗统计
        currentUsage = {
          prompt_tokens: event.prompt_tokens || 0,
          completion_tokens: event.completion_tokens || 0,
          total_tokens: event.total_tokens || 0,
          estimated: event.estimated || false
        };
        // 累加到会话总量
        sessionUsage.prompt += currentUsage.prompt_tokens;
        sessionUsage.completion += currentUsage.completion_tokens;
        sessionUsage.total += currentUsage.total_tokens;
        // 如果任意一次是估算的，标记为估算
        if (event.estimated) sessionUsage.estimated = true;
      }
    });

    if (typingEl.parentNode) typingEl.remove();
    if (toolIndicator?.parentNode) toolIndicator.remove();

    const finalText = accumulatedText || response || '';
    const elapsed = ((Date.now() - responseStartTime) / 1000).toFixed(1);

    if (!assistantBubble && finalText) {
      assistantBubble = appendMessage('assistant', finalText, `${now} · ${elapsed}s`);
    } else if (assistantBubble) {
      const bubble = assistantBubble.querySelector('.message-bubble');
      // Remove streaming cursor and render final
      bubble.innerHTML = renderMarkdown(finalText);
      addCodeCopyButtons(assistantBubble);
      const timeEl = assistantBubble.querySelector('.msg-time');
      if (timeEl) timeEl.textContent = `${now} · ${elapsed}s`;
    }

    chatHistory.push({ role: 'assistant', text: finalText, time: now });
    
    // 显示 token 消耗统计（精简版）
    const isEst = currentUsage?.estimated;
    const reason = isEst ? (currentUsage?.total_tokens ? t('token.streamingReason') : t('token.noUsageReason')) : '';
    const usageIndicator = document.createElement('div');
    usageIndicator.className = 'message assistant';
    usageIndicator.innerHTML = `<div class="message-bubble token-stats">
      ${t('token.stats', { current: currentUsage?.total_tokens || 0, reason, total: sessionUsage.total })}
    </div>`;
    chatArea.appendChild(usageIndicator);
    scrollToBottom();
    
    saveChatHistory();
  } catch (e) {
    if (typingEl.parentNode) typingEl.remove();
    if (toolIndicator?.parentNode) toolIndicator.remove();

    if (e.name === 'AbortError' || (e.message && (e.message.includes('已停止') || e.message.includes(t('llm.stopped'))))) {
      // 用户主动停止 — 保存已有内容，不显示错误
      const partial = accumulatedText || t('llm.stopped');
      if (!assistantBubble && partial.trim()) {
        assistantBubble = appendMessage('assistant', partial, now);
      } else if (assistantBubble) {
        const bubble = assistantBubble.querySelector('.message-bubble');
        bubble.innerHTML = renderMarkdown(partial);
      }
      chatHistory.push({ role: 'assistant', text: stripThinkTags(partial), time: now });
      saveChatHistory();
    } else {
      let errorMsg = e.message || t('common.unknownError');
      if (errorMsg.includes('Failed to fetch') || errorMsg.includes('NetworkError') || errorMsg.includes('net::ERR')) {
        errorMsg = t('llm.networkFailed');
      } else if (errorMsg.includes('timeout') || errorMsg.includes('Timeout')) {
        errorMsg = t('llm.requestTimeout');
      } else if (errorMsg.includes('session') || errorMsg.includes('401') || errorMsg.includes('login') || errorMsg.includes('OAuth')) {
        showError(t('status.sessionExpired'));
        try {
          await connectZStack();
          showError(t('status.reconnectedResend'));
          isProcessing = false;
          setStopButtonVisible(false);
          input.disabled = false;
          input.classList.remove('input-disabled');
          btnSend.disabled = !input.value.trim();
          scrollToBottom();
          return;
        } catch (re) {
          errorMsg = t('llm.sessionReconnectFailed', { message: re.message });
        }
      }
      lastFailedMsg = text;
      showErrorWithRetry(errorMsg);
    }
  }

  isProcessing = false;
  setStopButtonVisible(false);
  // 恢复输入框状态
  input.disabled = false;
  input.classList.remove('input-disabled');
  btnSend.disabled = !input.value.trim();
  scrollToBottom();
}

// --- UI Helpers ---
function appendMessage(role, text, time) {
  const div = document.createElement('div');
  div.className = `message ${role}`;

  const header = document.createElement('div');
  header.className = 'msg-header';
  const avatar = document.createElement('span');
  avatar.className = 'msg-avatar';
  avatar.innerHTML = role === 'user' ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>' : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M7 14l5-5 5 5z"/></svg>';
  header.appendChild(avatar);
  const label = document.createElement('span');
  label.textContent = role === 'user' ? t('common.user') : t('common.assistant');
  header.appendChild(label);
  div.appendChild(header);

  const bubble = document.createElement('div');
  bubble.className = 'message-bubble';
  if (role === 'assistant' && text) {
    bubble.innerHTML = renderMarkdown(text);
  } else {
    bubble.textContent = text;
  }
  div.appendChild(bubble);
  if (role === 'assistant') addCodeCopyButtons(div);

  const actions = document.createElement('div');
  actions.className = 'msg-actions';
  if (role === 'assistant') {
    const copyBtn = document.createElement('button');
    copyBtn.className = 'msg-action-btn';
    const copyIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>';
    copyBtn.innerHTML = `${copyIcon} ${t('common.copy')}`;
    copyBtn.addEventListener('click', () => {
      const raw = text || bubble.textContent;
      navigator.clipboard.writeText(raw).then(() => {
        copyBtn.innerHTML = `${CHECK_ICON} ${t('common.copied')}`;
        setTimeout(() => copyBtn.innerHTML = `${copyIcon} ${t('common.copy')}`, 1500);
      });
    });
    actions.appendChild(copyBtn);
  }
  if (time) {
    const ts = document.createElement('span');
    ts.className = 'msg-time';
    ts.textContent = time;
    actions.appendChild(ts);
  }
  div.appendChild(actions);

  chatArea.appendChild(div);
  scrollToBottom();
  return div;
}

function appendTyping() {
  const div = document.createElement('div');
  div.className = 'message assistant';
  div.innerHTML = `
    <div class="msg-header"><span class="msg-avatar"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M7 14l5-5 5 5z"/></svg></span><span>${t('common.assistant')}</span></div>
    <div class="message-bubble"><div class="typing"><span></span><span></span><span></span></div></div>`;
  chatArea.appendChild(div);
  scrollToBottom();
  return div;
}

function showMessage(msg) {
  const div = document.createElement('div');
  div.className = 'success-msg';
  div.innerHTML = msg;
  chatArea.appendChild(div);
  scrollToBottom();
  setTimeout(() => { if (div.parentNode) div.remove(); }, 5000);
}

function showError(msg) {
  const div = document.createElement('div');
  div.className = 'error-msg';
  div.innerHTML = msg;
  chatArea.appendChild(div);
  scrollToBottom();
  setTimeout(() => { if (div.parentNode) div.remove(); }, 8000);
}

function showErrorWithRetry(msg) {
  const div = document.createElement('div');
  div.className = 'error-msg error-with-retry';
  div.innerHTML = `<span>${escapeHtml(msg)}</span><button class="retry-btn">🔄 ${t('common.retry')}</button>`;
  div.querySelector('.retry-btn').addEventListener('click', () => {
    div.remove();
    if (lastFailedMsg) {
      input.value = lastFailedMsg;
      lastFailedMsg = null;
      sendMessage();
    }
  });
  chatArea.appendChild(div);
  scrollToBottom();
}

function exportConversation() {
  if (chatHistory.length === 0) {
    showError(t('export.empty'));
    return;
  }
  const lines = chatHistory.map(m => {
    const prefix = m.role === 'user' ? t('export.user') : t('export.assistant');
    const time = m.time ? ` [${m.time}]` : '';
    const body = stripThinkTags(m.text || '').trim();
    return `### ${prefix}${time}\n\n${body}\n`;
  });
  const envInfo = document.getElementById('zstack-endpoint')?.value?.trim();
  const header = `${t('export.title')}\n\n> ${t('export.time')}: ${new Date().toLocaleString(currentLocale)}${envInfo ? `  \n> ${t('export.env')}: ${envInfo}` : ''}\n`;
  const content = `${header}\n---\n\n${lines.join('\n---\n\n')}`;
  const blob = new Blob([content], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zstack-chat-${new Date().toISOString().slice(0,10)}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

function setStatus(state, text) {
  statusBar.className = `status-bar ${state}`;
  statusText.textContent = text;
}

function scrollToBottom() {
  chatArea.scrollTop = chatArea.scrollHeight;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// --- Chat History Persistence ---
async function saveChatHistory() {
  try {
    const toSave = chatHistory.slice(-50);
    await chrome.storage.local.set({ chatHistory: toSave });
  } catch (e) {
    console.error('Save chat history error:', e);
  }
}

async function loadChatHistory() {
  try {
    const data = await chrome.storage.local.get('chatHistory');
    if (!data.chatHistory || data.chatHistory.length === 0) return;

    chatHistory = data.chatHistory;
    sessionUsage = { prompt: 0, completion: 0, total: 0, estimated: false };
    const welcome = chatArea.querySelector('.welcome-msg');
    if (welcome) welcome.remove();

    for (const msg of chatHistory) {
      appendMessage(msg.role, msg.text, msg.time);
      if (msg.role === 'user') {
        llm.messages.push({ role: 'user', content: msg.text });
      } else if (msg.role === 'assistant') {
        llm.messages.push({ role: 'assistant', content: msg.text });
      }
    }
    scrollToBottom();
  } catch (e) {
    console.error('Load chat history error:', e);
  }
}

// --- Start ---
init();

// ========== Environment Management ==========

function renderEnvSelector() {
  const select = document.getElementById('env-select');
  select.innerHTML = `<option value="">${t('env.add')}</option>`;
  
  environments.forEach((env, index) => {
    const option = document.createElement('option');
    option.value = index;
    option.textContent = `${env.name} (${env.platform} - ${env.endpoint})`;
    if (index === currentEnvId) option.selected = true;
    select.appendChild(option);
  });
  
  // 显示当前环境名
  const envName = currentEnvId !== null && environments[currentEnvId] 
    ? environments[currentEnvId].name 
    : t('env.noneSelected');
  document.getElementById('status-text').textContent = envName;
}

function setupEnvEventListeners() {
  const envSelect = document.getElementById('env-select');
  
  const btnAddEnv = document.getElementById('btn-add-env');
  
  // 选择环境 - 加载配置并自动连接
  envSelect.addEventListener('change', async (e) => {
    const idx = parseInt(e.target.value);
    if (isNaN(idx)) {
      // 添加新环境 - 清空表单
      document.getElementById('env-name').value = '';
      document.getElementById('zstack-endpoint').value = '';
      document.getElementById('zstack-account').value = 'admin';
      document.getElementById('zstack-password').value = '';
      document.getElementById('platform-type').value = 'zstack';
      currentEnvId = null;
      setStatus('disconnected', t('env.addPrompt'));
    } else {
      // 选中已有环境 - 加载配置并自动连接
      currentEnvId = idx;
      const env = environments[idx];
      if (env) {
        document.getElementById('platform-type').value = env.platform || 'zstack';
        document.getElementById('env-name').value = env.name || '';
        document.getElementById('zstack-endpoint').value = env.endpoint || '';
        document.getElementById('zstack-account').value = env.account || 'admin';
        document.getElementById('zstack-password').value = env.password || '';
        
        // 自动连接
        setStatus('connecting', t('status.connecting'));
        try {
          zstack.configure(env.endpoint);
          await zstack.login(env.account, env.password);
          setStatus('connected', t('status.connected', { endpoint: env.endpoint }));
          
          // 清空对话历史
          llm.clearHistory();
          chatHistory = [];
          chrome.storage.local.set({ chatHistory: [] });
          
          configureLLM();
          showMessage(`${CHECK_ICON} ${t('env.switched', { name: env.name })}`);
        } catch (err) {
          setStatus('disconnected', t('status.failed'));
          showError(t('zstack.connectionFailed', { message: err.message }));
        }
      }
    }
  });
  
  // 连接按钮 - 保存并连接
  
  // 添加环境按钮 - 打开设置页面准备新增
  btnAddEnv?.addEventListener('click', () => {
    currentEnvId = null;  // 标记为新增模式
    document.getElementById('env-select').value = '';
    setStatus('disconnected', t('env.newPrompt'));
    // 打开设置面板
    settingsPanel.classList.remove('hidden');
    document.querySelectorAll('.settings-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.settings-content').forEach(c => c.classList.add('hidden'));
    document.querySelector('.settings-tab[data-tab="zstack"]').classList.add('active');
    document.getElementById('tab-zstack').classList.remove('hidden');
  });
  
  // 删除环境按钮
  const btnDeleteEnv = document.getElementById('btn-delete-env');
  btnDeleteEnv?.addEventListener('click', async () => {
    if (currentEnvId === null || currentEnvId === undefined || !environments[currentEnvId]) {
      showError(t('env.selectDeleteFirst'));
      return;
    }
    const envName = environments[currentEnvId].name;
    if (!confirm(t('env.deleteConfirm', { name: envName }))) {
      return;
    }
    environments.splice(currentEnvId, 1);
    currentEnvId = null;
    await chrome.storage.local.set({ environments, currentEnvId });
    
    // 清除连接状态
    zstack.logout();
    await chrome.storage.local.remove(['zstackEndpoint', 'zstackAccount', 'zstackPassword']);
    
    renderEnvSelector();
    // 清空表单
    document.getElementById('env-name').value = '';
    document.getElementById('zstack-endpoint').value = '';
    document.getElementById('zstack-account').value = 'admin';
    document.getElementById('zstack-password').value = '';
    setStatus('disconnected', t('env.deletedStatus'));
    showMessage(`${CHECK_ICON} ${t('env.deleted')}`);
  });
  
  // AI 模型配置按钮
  const btnLLMConfig = document.getElementById('btn-llm-config');
  btnLLMConfig?.addEventListener('click', () => {
    settingsPanel.classList.remove('hidden');
    document.querySelectorAll('.settings-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.settings-content').forEach(c => c.classList.add('hidden'));
    document.querySelector('.settings-tab[data-tab="llm"]').classList.add('active');
    document.getElementById('tab-llm').classList.remove('hidden');
  });
}

// AES-GCM 加密/解密（使用用户密码 + PBKDF2 派生密钥）
// 导出文件中只包含: salt + iv + ciphertext，无密钥信息
async function deriveKey(password, salt) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptConfig(data, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const enc = new TextEncoder();
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    enc.encode(JSON.stringify(data))
  );
  // Pack: salt(16) + iv(12) + ciphertext
  const buf = new Uint8Array(salt.length + iv.length + ciphertext.byteLength);
  buf.set(salt, 0);
  buf.set(iv, salt.length);
  buf.set(new Uint8Array(ciphertext), salt.length + iv.length);
  return btoa(String.fromCharCode(...buf));
}

async function decryptConfig(encrypted, password) {
  try {
    const raw = Uint8Array.from(atob(encrypted), c => c.charCodeAt(0));
    const salt = raw.slice(0, 16);
    const iv = raw.slice(16, 28);
    const ciphertext = raw.slice(28);
    const key = await deriveKey(password, salt);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
  } catch {
    return null;
  }
}

// 旧版 v1.2 XOR 解密（向后兼容，仅用于导入旧配置文件）
function legacyDecryptConfig(encrypted) {
  const key = 'zstack-ai-secret-key-v1';
  try {
    const str = atob(encrypted);
    let result = '';
    for (let i = 0; i < str.length; i++) {
      result += String.fromCharCode(str.charCodeAt(i) ^ key.charCodeAt(i % key.length));
    }
    return JSON.parse(result);
  } catch {
    return null;
  }
}
