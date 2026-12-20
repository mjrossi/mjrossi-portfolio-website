// Submit handler for the newsletter form. A static asset, not bundled, so it
// loads as an external script under `script-src 'self'` exactly as written.
// Only Subscribe.astro may load it (/blog and published posts); smoke asserts
// it stays off `/`.
//
// THE STATUS LINE AND THE WIDGET ARE SIBLINGS OF THE FORM, not children, so
// `form.replaceWith` on success keeps the status line. Resolve them from the
// <aside>: from the form they are null, and the throw after preventDefault
// leaves a form that silently does nothing. Smoke guards the selector.

(() => {
  const form = document.getElementById('newsletter-form');
  if (!form) return;

  const root = form.closest('aside') ?? document;
  // A detached fallback, not a bail-out: bailing leaves a NATIVE submit, a GET
  // that puts the address in history and access logs.
  const msg = root.querySelector('.newsletter-msg') ?? document.createElement('p');
  const btn = form.querySelector('button[type=submit]');
  const emailInput = form.querySelector('input[name=email]');
  const hpInput = form.querySelector('input[name=company]');

  // The index band's widget is rendered here, on first use; a post's card
  // renders itself. Subscribe.astro sets the attribute and says why.
  const widget = root.querySelector('.cf-turnstile');
  let rendered = !root.hasAttribute?.('data-turnstile-on-use');

  function renderWidget() {
    if (rendered || !widget || !window.turnstile) return;
    rendered = true;
    const { sitekey, theme, size, appearance } = widget.dataset;
    window.turnstile.render(widget, { sitekey, theme, size, appearance });
  }

  form.addEventListener('focusin', renderWidget);

  // A reader with autofill can submit before the check finishes. Resolves to ''
  // once a challenge is showing, the loader has failed, or 10s pass.
  async function waitForToken() {
    const deadline = Date.now() + 10_000;
    for (;;) {
      renderWidget();
      const token = rendered ? window.turnstile?.getResponse?.() : '';
      if (token) return token;
      const challengeShown = widget?.offsetHeight > 0;
      const loaderFailed = !window.turnstile && document.readyState === 'complete';
      if (challengeShown || loaderFailed || Date.now() > deadline) return '';
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  // Text and nodes, so the fallback can carry a link; never parsed as HTML.
  function showMessage(...parts) {
    msg.replaceChildren(...parts);
    msg.classList.add('is-error');
    btn.disabled = false;
  }

  // For errors after a token was sent: tokens are single-use, so get a new one.
  function showError(...parts) {
    showMessage(...parts);
    window.turnstile?.reset?.();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = emailInput.value.trim();
    const company = hpInput.value;

    msg.classList.remove('is-error');
    msg.textContent = '';

    if (!email) {
      showMessage('Please enter your email.');
      return;
    }

    btn.disabled = true;
    msg.textContent = 'Subscribing…';

    const turnstileToken = await waitForToken();
    if (!turnstileToken) {
      showMessage(
        window.turnstile
          ? 'Please complete the spam check.'
          : "Couldn't reach the spam-check service. Try again shortly.",
      );
      return;
    }

    try {
      const res = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, turnstileToken, company }),
      });
      if (res.ok) {
        const success = document.createElement('p');
        success.className = 'newsletter-success';
        success.textContent = 'Check your inbox to confirm your subscription.';
        // Clear the siblings, or a leftover checkbox reads as an unfinished signup.
        root.querySelector('.cf-turnstile')?.replaceChildren();
        msg.classList.remove('is-error');
        msg.textContent = '';
        form.replaceWith(success);
        return;
      }
      const data = await res.json().catch(() => ({}));
      // (A) user-fixable, (B) transient, and everything else — misconfig or
      // probes — as one fallback linking /api/contact (the address is in no
      // static file). The server still logs each code distinctly.
      const contact = document.createElement('a');
      contact.href = '/api/contact';
      contact.textContent = 'contact me';
      const fallback = ["Something's off on our end. Please ", contact, " and I'll add you manually."];
      const messages = {
        // (A) user-fixable
        invalid_email: 'That email address looks off.',
        missing_turnstile_token: 'Please complete the spam check.',
        turnstile_failed: 'Spam check failed. Try again.',
        // (B) transient infra — naming where the flake is helps the retry decision
        rate_limited: 'Subscription temporarily rate-limited. Try again in a few minutes.',
        upstream: 'Our email provider returned an error. Try again shortly.',
        upstream_unreachable:
          "Couldn't reach our email provider. Check your connection and try again.",
        turnstile_unreachable: "Couldn't reach the spam-check service. Try again shortly.",
      };
      showError(...(Object.hasOwn(messages, data.error) ? [messages[data.error]] : fallback));
    } catch {
      showError('Network error. Please try again.');
    }
  });
})();
