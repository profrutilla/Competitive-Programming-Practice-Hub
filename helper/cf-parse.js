// Turns the raw HTML of a Codeforces problem page into a Statement. Classic script: adds to globalThis.CFP.
(() => {
  const CFP = (globalThis.CFP ||= {});

  const tidy = (s) => s.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

  function property(header, selector) {
    const el = header?.querySelector(selector);
    if (!el) return '';
    const copy = el.cloneNode(true);
    copy.querySelectorAll('.property-title').forEach((n) => n.remove());
    return tidy(copy.textContent);
  }

  function firstNumber(text) {
    const m = /\d+(?:[.,]\d+)?/.exec(text);
    return m ? Number(m[0].replace(',', '.')) : null;
  }

  CFP.timeLimitMs = (text) => {
    const n = firstNumber(text);
    if (n === null) return 2000;
    return Math.round(/\bms\b|millisec|миллисек/i.test(text) ? n : n * 1000);
  };

  CFP.memoryLimitMb = (text) => {
    const n = firstNumber(text);
    if (n === null) return 256;
    if (/\bGB\b|gigab|гигаб/i.test(text)) return Math.round(n * 1024);
    if (/\bKB\b|kilob|килоб/i.test(text)) return Math.max(1, Math.round(n / 1024));
    return Math.round(n);
  };

  /** Text of a sample <pre>: one div per line (new pages), or newlines and <br> (old pages). */
  CFP.preText = (pre) => {
    const lines = pre.querySelectorAll('.test-example-line');
    let text;
    if (lines.length) {
      text = Array.from(lines, (l) => l.textContent.replace(/\r?\n/g, '')).join('\n');
    } else {
      text = '';
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) text += child.data;
          else if (child.nodeType !== 1) continue;
          else if (child.tagName === 'BR') text += '\n';
          else {
            const block = /^(DIV|P)$/.test(child.tagName);
            if (block && text && !text.endsWith('\n')) text += '\n';
            walk(child);
            if (block && !text.endsWith('\n')) text += '\n';
          }
        }
      };
      walk(pre);
    }
    text = text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/^\n+/, '').replace(/\s+$/, '');
    return text ? text + '\n' : '';
  };

  function absolute(value, base) {
    try {
      const u = new URL(value, base);
      if (u.protocol === 'http:' && /(^|\.)codeforces\.(com|org)$/.test(u.hostname)) u.protocol = 'https:';
      return /^(https?|data|mailto):$/.test(u.protocol) ? u.href : null;
    } catch { return null; }
  }

  function clean(root, base) {
    root.querySelectorAll('script, style, link, meta, base, iframe, object, embed, form, input, button').forEach((n) => n.remove());
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const { name, value } of Array.from(el.attributes)) {
        if (/^on/i.test(name) || name === 'srcset' || name === 'srcdoc') el.removeAttribute(name);
        else if (/^(src|href|xlink:href)$/i.test(name)) {
          const url = absolute(value, base);
          if (url) el.setAttribute(name, url); else el.removeAttribute(name);
        }
      }
    }
  }

  /** doc: a document parsed from the raw HTML (before MathJax). Returns null when there is no statement in it. */
  CFP.parseStatement = (doc, baseUrl) => {
    const root = doc.querySelector('.problem-statement');
    if (!root) return null;
    const header = root.querySelector('.header');
    const timeLimit = property(header, '.time-limit');
    const memoryLimit = property(header, '.memory-limit');

    const samples = [];
    for (const test of root.querySelectorAll('.sample-test')) {
      const inputs = test.querySelectorAll('.input pre');
      const outputs = test.querySelectorAll('.output pre');
      inputs.forEach((pre, i) => samples.push({
        input: CFP.preText(pre), output: outputs[i] ? CFP.preText(outputs[i]) : '',
      }));
    }

    const body = root.cloneNode(true);
    for (const child of Array.from(body.children)) {
      if (child.matches('.header, .sample-tests')) child.remove();
    }
    clean(body, baseUrl);
    return {
      title: tidy(header?.querySelector('.title')?.textContent ?? ''),
      timeLimit, timeLimitMs: CFP.timeLimitMs(timeLimit),
      memoryLimit, memoryLimitMb: CFP.memoryLimitMb(memoryLimit),
      html: body.innerHTML.trim(), samples, fetchedAt: Date.now(),
    };
  };
})();
