import MarkdownIt from './markdown-it.mjs';

export const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

export const markdown = new MarkdownIt({ html: false }).disable('image');
markdown.block.ruler.before('html_block', 'disclosure', (state, start, end, silent) => {
  if (state.sCount[start] - state.blkIndent >= 4) return false;
  const line = state.src.slice(state.bMarks[start] + state.tShift[start], state.eMarks[start]).trim();
  const match = /^(?:(<details(?:\s+open)?\s*>)\s*)?(?:<summary\s*>(.*?)<\/summary\s*>\s*)?(?:(<\/details\s*>)\s*)?$/i.exec(line);
  if (!match || !line) return false;
  if (silent) return true;
  const html = content => { state.push('html_block', '', 0).content = content + '\n'; };
  if (match[1]) html('<details class="markdown-details"' + (/\sopen[\s>]/i.test(match[1]) ? ' open' : '') + '>');
  if (match[2] !== undefined) {
    html('<summary>');
    const text = state.push('inline', '', 0); text.content = match[2]; text.children = [];
    html('</summary>');
  }
  if (match[3]) html('</details>');
  state.line = start + 1;
  return true;
}, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });

export function displayPaths(text) {
  return text.replace(/(^|[\s"'`=:(])\/(?:Users|home)\/[^/\s"'`:]+/g, '$1~');
}

export function formatToolDuration(durationMs) {
  const seconds = Math.round(durationMs / 1000);
  return durationMs < 1000 ? `${Math.round(durationMs)}ms` : durationMs < 60000 ? `${(durationMs / 1000).toFixed(1)}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function terminalCode(code, tag = 'pre', className) {
  const node = el(tag, undefined, className);
  const tokens = /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>"(?:\\.|[^"\\\n])*(?:"|$)|'(?:\\.|[^'\\\n])*(?:'|$)|`(?:\\.|[^`\\])*(?:`|$))|(?<keyword>\b(?:import|from|export|default|as|const|let|var|await|async|if|else|return|throw|new|for|of|function|try|catch|class|extends|switch|case|break|while)\b)|(?<literal>\b(?:true|false|null|undefined|0x[\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)|(?<property>\b[A-Za-z_$][\w$]*(?=\s*:))|(?<method>\b[A-Za-z_$][\w$]*(?=\s*\())/g;
  const preview = code.slice(0, 4000);
  let end = 0;
  for (const match of preview.matchAll(tokens)) {
    let kind = Object.keys(match.groups).find(key => match.groups[key] !== undefined);
    if (kind === 'string' && /^\s*:/.test(preview.slice(match.index + match[0].length))) kind = 'property';
    node.append(code.slice(end, match.index), el('span', match[0], kind));
    end = match.index + match[0].length;
  }
  node.append(code.slice(end)); return node;
}

export function terminalRun(id, status, source, output, trace, duration, startedAt, truncated, expanded) {
  const block = el('section', undefined, 'pi-terminal');
  block.dataset.toolId = id; block.dataset.status = status; block.dataset.scrollKey = 'terminal:' + id;
  block.append(el('strong', 'codemode'));
  const more = (key, label, node) => {
    const details = el('details'); details.dataset.disclosureId = `terminal:${id}:${key}`;
    details.open = expanded.get(details.dataset.disclosureId) ?? false;
    details.append(el('summary', label), node); return details;
  };
  const lines = (key, value, max, render) => {
    if (!value) return;
    const rows = value.trimEnd().split('\n');
    block.append(render(rows.slice(0, max).join('\n')));
    if (rows.length > max) block.append(more(key, `… ${rows.length - max} more ${rows.length === max + 1 ? 'line' : 'lines'}`, render(rows.slice(max).join('\n'))));
  };
  if (source) lines('script', displayPaths(source), 2, terminalCode);
  const callRows = calls => {
    const list = el('ul');
    for (const call of calls) {
      const row = el('li'), mark = el('span', ({ running: '…', ok: '✓', error: '✗', cancelled: '⊘' })[call.status]);
      mark.setAttribute('aria-hidden', 'true'); row.dataset.status = call.status;
      row.append(mark, el('span', ({ running: 'Running', ok: 'Complete', error: 'Failed', cancelled: 'Cancelled' })[call.status] + ': ', 'sr-only'), ' ', el('b', call.name), ' ', terminalCode(displayPaths(call.args), 'span'));
      if (Number.isFinite(call.durationMs)) row.append(el('small', ' ' + formatToolDuration(call.durationMs)));
      if (call.cost > 0) row.append(el('small', ' $' + (call.cost >= .01 ? call.cost.toFixed(2) : call.cost.toPrecision(2))));
      if (call.error) row.append(el('div', displayPaths(call.error), 'call-error'));
      list.append(row);
    }
    return list;
  };
  if (trace.omitted) block.append(el('small', `${trace.omitted} earlier calls omitted on mobile`));
  const earlier = trace.calls.length - 3;
  if (earlier > 0) block.append(more('calls', `… ${earlier} earlier ${earlier === 1 ? 'call' : 'calls'}`, callRows(trace.calls.slice(0, earlier))));
  if (trace.calls.length) block.append(callRows(trace.calls.slice(-3)));
  if (status !== 'working') {
    const body = output.replace(/^Script (?:completed|failed)\r?\nWall time [\d.]+ seconds\r?\nOutput:\r?\n\s*\n?/, '');
    const codeOutput = /^[ \t]*(?:(?:import|export|const|let|var|function|class|async|await)\b|(?:\{\s*"|\[\s*\{)|"[^"\n]+"\s*:)/m.test(body);
    lines('output', body, 2, text => codeOutput ? terminalCode(text, 'pre', 'terminal-output') : el('pre', text, 'terminal-output'));
  }
  if (truncated) block.append(el('small', 'Output shortened for mobile.'));
  const timing = el('small', status === 'working' ? 'Running…' : (status === 'error' ? 'Failed' : 'Complete') + (Number.isFinite(duration) ? ' · Took ' + formatToolDuration(duration) : ''));
  if (status === 'working' && Number.isFinite(startedAt)) timing.dataset.terminalStarted = startedAt;
  block.append(timing); return block;
}
