import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export default function files(pi) {
  const root = realpathSync(process.cwd());
  const paths = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString().split('\0').filter(Boolean);
  const string = { type: 'string' };
  for (const [name, description, fields] of [
    ['list', 'List tracked filenames containing the given text (empty for all).', ['contains']],
    ['read', 'Open a tracked UTF-8 file.', ['path']],
    ['edit', 'Replace one unique literal string in a tracked source file.', ['path', 'old', 'replacement']]
  ]) {
    pi.registerTool({name, label: name, description, parameters: {type: 'object', properties: Object.fromEntries(fields.map(f => [f, string])), required: fields}, async execute(_id, args) {
      let text;
      if (name === 'list') text = paths.filter(p => p.includes(args.contains)).join('\n');
      else {
        if (!paths.includes(args.path)) throw Error('Not a tracked file');
        const file = resolve(root, args.path);
        if (realpathSync(file) !== file) throw Error('Not a regular tracked path');
        text = readFileSync(file, 'utf8');
        if (text.includes('\0')) throw Error('Not text');
        if (name === 'edit') {
          if (!/\.(m?js|ts|css|html)$/.test(file) || !args.old || text.split(args.old).length !== 2) throw Error('Expected one literal match in source');
          writeFileSync(file, text.replace(args.old, () => args.replacement));
          text = 'Applied';
        }
      }
      return {content: [{type: 'text', text: text.slice(0, 100000)}], details: {}};
    }});
  }
}
