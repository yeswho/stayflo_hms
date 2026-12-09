// PreToolUse hook (Edit|Write): before a UI file is edited, remind Claude of the design workflow in CLAUDE.md.
// It only adds context and never blocks. Silent for non-UI files.
import { readFileSync } from 'node:fs';

let path = '';
try {
  path = JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.file_path ?? '';
} catch {}

const isUi = /\/src\/(?:app|components|features)\/.+\.tsx$/.test(path) || /\/src\/styles\/.+\.css$/.test(path);
if (isUi && !/\.test\.tsx$|\.stories\.tsx$/.test(path)) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      additionalContext: 'UI file: follow CLAUDE.md "Frontend & UI design workflow". Load impeccable (PRODUCT.md/DESIGN.md, reference/craft-floor.md), emil-design-eng and apple-design first (design-taste-frontend only for public pages), keep the house visual rules, and run /impeccable audit + polish when the page or component is done.',
    },
  }));
}
