import { parse } from '@babel/parser';
import traverseImport from '@babel/traverse';

const traverse = typeof traverseImport === 'function' ? traverseImport : traverseImport.default;
const DIALOG_COMPONENTS = new Set(['Dialog', 'AlertDialog', 'Drawer', 'Sheet']);

function jsxElementName(node) {
  if (!node) return null;
  if (node.type === 'JSXIdentifier') return node.name;
  if (node.type === 'JSXMemberExpression') return node.property?.name ?? null;
  return null;
}

function containsDialogJsx(node) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'JSXElement') {
    const name = jsxElementName(node.openingElement?.name);
    if (name && DIALOG_COMPONENTS.has(name)) {
      return { name, loc: node.loc };
    }
    for (const child of node.children ?? []) {
      const hit = containsDialogJsx(child);
      if (hit) return hit;
    }
  }
  if (node.type === 'JSXFragment') {
    for (const child of node.children ?? []) {
      const hit = containsDialogJsx(child);
      if (hit) return hit;
    }
  }
  return null;
}

function isNullishLiteral(node) {
  if (!node) return true;
  if (node.type === 'NullLiteral') return true;
  if (node.type === 'BooleanLiteral' && node.value === false) return true;
  if (node.type === 'Identifier' && node.name === 'undefined') return true;
  return false;
}

export function dialogLifecycleIssues(source, filePath = '<unknown>') {
  const issues = [];
  const ast = parse(source, {
    sourceType: 'module',
    plugins: ['typescript', 'jsx'],
  });

  traverse(ast, {
    JSXExpressionContainer(path) {
      const expr = path.node.expression;

      if (expr.type === 'LogicalExpression' && expr.operator === '&&') {
        const hit = containsDialogJsx(expr.right);
        if (hit) {
          const line = hit.loc?.start?.line ?? path.node.loc?.start?.line ?? '?';
          issues.push(
            `${filePath}:${line} <${hit.name}> is conditionally mounted via "&&". Keep Dialogs mounted and control visibility via open={...}.`,
          );
        }
      }

      if (expr.type === 'ConditionalExpression') {
        const hitConsequent = containsDialogJsx(expr.consequent);
        if (hitConsequent && isNullishLiteral(expr.alternate)) {
          const line = hitConsequent.loc?.start?.line ?? path.node.loc?.start?.line ?? '?';
          issues.push(
            `${filePath}:${line} <${hitConsequent.name}> is conditionally mounted via ternary. Keep Dialogs mounted and control visibility via open={...}.`,
          );
        }

        const hitAlternate = containsDialogJsx(expr.alternate);
        if (hitAlternate && isNullishLiteral(expr.consequent)) {
          const line = hitAlternate.loc?.start?.line ?? path.node.loc?.start?.line ?? '?';
          issues.push(
            `${filePath}:${line} <${hitAlternate.name}> is conditionally mounted via ternary. Keep Dialogs mounted and control visibility via open={...}.`,
          );
        }
      }
    },
  });

  return issues;
}
