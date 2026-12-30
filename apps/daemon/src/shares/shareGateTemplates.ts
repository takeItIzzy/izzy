import { EYE_ICON_SVG, EYE_OFF_ICON_SVG, IZZY_LOGO_SVG } from './shareGateIcons';
import { SHARED_CSS } from './shareGateStyles';

export type ShareGateTone = 'neutral' | 'warning' | 'error';

export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderShellDocument(
  pageTitle: string,
  tone: ShareGateTone,
  innerHtml: string,
  scriptHtml = '',
): string {
  return (
    `<!doctype html><html lang="zh-CN"><head>` +
    `<meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light dark">` +
    `<title>${escapeHtml(pageTitle)}</title>` +
    `<style>${SHARED_CSS}</style>` +
    `</head><body>` +
    `<main class="card tone-${tone}">` +
    `<div class="aura" aria-hidden="true"></div>` +
    `<div class="veil" aria-hidden="true"></div>` +
    `<div class="rim" aria-hidden="true"></div>` +
    `<div class="inner">${innerHtml}</div>` +
    `</main>` +
    scriptHtml +
    `</body></html>`
  );
}

export function renderStatusHtml(
  title: string,
  message: string,
  status: number,
  tone: ShareGateTone = 'error',
): Response {
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const html = renderShellDocument(
    title,
    tone,
    `<div class="head"><span class="crest">${IZZY_LOGO_SVG}</span><h1>${safeTitle}</h1><p class="desc">${safeMessage}</p></div>`,
  );
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export function renderPasscodeHtml(
  title: string,
  errorMsg?: string,
  nextPath = '/',
): Response {
  const heading = title.trim() || 'Izzy 预览';
  const safeHeading = escapeHtml(heading);
  const safeNextPath = escapeHtml(nextPath);
  const hasError = Boolean(errorMsg);
  const tone: ShareGateTone = hasError ? 'error' : 'neutral';
  const describedBy = hasError ? 'passcode-err' : 'passcode-hint';
  const invalidAttr = hasError ? ' aria-invalid="true"' : '';
  const rowClass = hasError ? 'field-row shake' : 'field-row';
  const errHtml = `<p id="passcode-err" class="err" role="alert"${hasError ? '' : ' hidden'}>${hasError ? escapeHtml(errorMsg!) : ''}</p>`;
  const scriptHtml = `<script>
(function () {
  var card = document.querySelector('.card');
  var row = document.querySelector('.field-row');
  var input = document.getElementById('passcode');
  var nextInput = document.getElementById('next-path');
  var toggle = document.getElementById('toggle-vis');
  var form = document.querySelector('form');
  var btn = document.getElementById('submit-btn');
  var errEl = document.getElementById('passcode-err');
  var navTimer = null;

  function clearNavTimer() {
    if (navTimer !== null) {
      window.clearTimeout(navTimer);
      navTimer = null;
    }
  }

  function resetSubmitState() {
    clearNavTimer();
    if (btn) {
      btn.disabled = false;
      btn.textContent = '进入预览';
    }
  }

  function showError(message, shakeInput) {
    resetSubmitState();
    if (card) {
      card.classList.remove('tone-neutral');
      card.classList.add('tone-error');
    }
    if (errEl) {
      errEl.textContent = message;
      errEl.hidden = false;
    }
    if (input) {
      input.setAttribute('aria-describedby', 'passcode-err');
      if (shakeInput) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        input.select();
      }
    }
    if (shakeInput && row) {
      row.classList.remove('shake');
      void row.offsetWidth;
      row.classList.add('shake');
    }
  }

  window.addEventListener('pageshow', resetSubmitState);

  if (toggle && input) {
    toggle.addEventListener('click', function () {
      var next = toggle.getAttribute('aria-pressed') !== 'true';
      toggle.setAttribute('aria-pressed', next ? 'true' : 'false');
      toggle.setAttribute('aria-label', next ? '隐藏口令' : '显示口令');
      input.type = next ? 'text' : 'password';
      input.focus();
    });
  }
  if (input) {
    input.addEventListener('input', function () {
      input.removeAttribute('aria-invalid');
      input.setAttribute('aria-describedby', 'passcode-hint');
      if (errEl) {
        errEl.hidden = true;
        errEl.textContent = '';
      }
      if (card) {
        card.classList.remove('tone-error');
        card.classList.add('tone-neutral');
      }
    });
  }
  if (form && btn && input) {
    form.addEventListener('submit', function (ev) {
      if (!form.checkValidity()) return;
      if (typeof window.fetch !== 'function') {
        btn.disabled = true;
        btn.textContent = '进入中…';
        return;
      }
      ev.preventDefault();
      if (btn.disabled) return;
      clearNavTimer();
      btn.disabled = true;
      btn.textContent = '进入中…';
      if (errEl) {
        errEl.hidden = true;
        errEl.textContent = '';
      }
      var fallbackNext = (nextInput && nextInput.value) || '/';
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      var fetchTimer = controller
        ? window.setTimeout(function () {
            controller.abort();
          }, 15000)
        : null;
      window
        .fetch('/__izzy_share__/unlock', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: input.value, next: fallbackNext }),
          signal: controller ? controller.signal : undefined,
        })
        .then(function (res) {
          if (fetchTimer !== null) window.clearTimeout(fetchTimer);
          return res
            .json()
            .catch(function () {
              return {};
            })
            .then(function (data) {
              if (!res.ok) {
                showError(
                  (data && typeof data.error === 'string' && data.error) || '口令错误',
                  res.status === 401,
                );
                return;
              }
              var targetUrl =
                (data && typeof data.redirectTo === 'string' && data.redirectTo) || fallbackNext;
              if (targetUrl.indexOf('#') === -1 && window.location.hash) {
                targetUrl += window.location.hash;
              }
              btn.textContent = '正在加载预览…';
              navTimer = window.setTimeout(function () {
                showError('页面加载超时，请重试', false);
              }, 15000);
              window.location.replace(targetUrl);
            });
        })
        .catch(function (err) {
          if (fetchTimer !== null) window.clearTimeout(fetchTimer);
          var msg =
            err && err.name === 'AbortError'
              ? '网络连接超时，请检查网络后重试'
              : '网络连接失败，请稍后重试';
          showError(msg, false);
        });
    });
  }
})();
</script>`;
  const inner =
    `<div class="head">` +
    `<span class="crest">${IZZY_LOGO_SVG}</span>` +
    `<h1 id="gate-title">${safeHeading}</h1>` +
    `<p class="sub" id="passcode-hint">需要访问口令</p>` +
    `</div>` +
    `<form class="form" method="POST" action="/__izzy_share__/unlock" aria-labelledby="gate-title">` +
    `<input type="hidden" id="next-path" name="next" value="${safeNextPath}">` +
    `<label for="passcode" class="sr-only">访问口令</label>` +
    `<div class="${rowClass}">` +
    `<input id="passcode" class="input" type="password" name="passcode" placeholder="输入访问口令" autocomplete="current-password" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="done" aria-describedby="${describedBy}"${invalidAttr} autofocus required>` +
    `<button type="button" id="toggle-vis" class="eye-btn" aria-pressed="false" aria-label="显示口令">${EYE_ICON_SVG}${EYE_OFF_ICON_SVG}</button>` +
    `</div>` +
    errHtml +
    `<button type="submit" id="submit-btn" class="cta">进入预览</button>` +
    `</form>`;
  const html = renderShellDocument(heading, tone, inner, scriptHtml);
  return new Response(html, {
    status: 401,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
