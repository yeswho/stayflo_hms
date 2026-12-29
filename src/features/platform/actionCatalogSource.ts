import type { ActionEntry, ActionField } from './actionCatalogModel';
import path from 'node:path';
import ts from 'typescript';

// Builds the catalog /admin lists (ARCHITECTURE §8.3) from the source: every `action()`, `platformAction()` and
// `guestAction()` definition, and every other function a 'use server' file exports (lookups and upload links,
// which check their own permission). The input fields come from the type checker, so they are what the
// handler receives after Zod. Run by `npm run gen:actions`; actionCatalog.test.ts fails when the JSON is stale.

const KINDS = { action: 'staff', platformAction: 'platform', guestAction: 'guest', partnerAction: 'partner' } as const;
const MAX_TYPE = 90;

/** A definition property's literal value, through spreads of shared settings (`{ name, ...manage }`). */
function literal(checker: ts.TypeChecker, definition: ts.ObjectLiteralExpression, name: string): string | boolean | null {
  for (const p of definition.properties) {
    if (ts.isPropertyAssignment(p) && p.name.getText() === name) {
      const value = p.initializer;
      if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
        return value.text;
      }
      if (value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword) {
        return value.kind === ts.SyntaxKind.TrueKeyword;
      }
    }
  }
  // Spread in from shared settings (`...manage`, declared `as const`)
  const symbol = checker.getTypeAtLocation(definition).getProperty(name);
  if (!symbol) {
    return null;
  }
  const type = checker.getTypeOfSymbolAtLocation(symbol, definition);
  if (type.isStringLiteral()) {
    return type.value;
  }
  const intrinsic = (type as { intrinsicName?: string }).intrinsicName;
  return intrinsic === 'true' ? true : intrinsic === 'false' ? false : null;
}

const str = (value: string | boolean | null) => (typeof value === 'string' ? value : null);

function typeText(checker: ts.TypeChecker, type: ts.Type, at: ts.Node): string {
  const full = checker.typeToString(type, at, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseSingleQuotesForStringLiteralType);
  return full.length > MAX_TYPE ? `${full.slice(0, MAX_TYPE - 1)}…` : full;
}

function fieldsOf(checker: ts.TypeChecker, type: ts.Type, at: ts.Node): ActionField[] {
  const object = checker.getApparentType(type);
  if (object.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any) || checker.isArrayType(object)) {
    return [];
  }
  return checker.getPropertiesOfType(object).map((symbol) => {
    const fieldType = checker.getTypeOfSymbolAtLocation(symbol, at);
    const optional = (symbol.flags & ts.SymbolFlags.Optional) !== 0;
    return { name: symbol.name, type: typeText(checker, optional ? checker.getNonNullableType(fieldType) : fieldType, at), optional };
  });
}

/** The `input` the handler destructures, typed as z.output of the definition's schema. */
function handlerInput(checker: ts.TypeChecker, handler: ts.Expression | undefined): ActionField[] {
  if (!handler || !(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler)) || handler.parameters.length === 0) {
    return [];
  }
  const param = handler.parameters[0]!;
  const input = checker.getTypeAtLocation(param).getProperty('input');
  return input ? fieldsOf(checker, checker.getTypeOfSymbolAtLocation(input, param), param) : [];
}

const isUseServer = (file: ts.SourceFile) => {
  const first = file.statements[0];
  return first !== undefined && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === 'use server';
};

const exported = (node: ts.Node) => ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some(m => m.kind === ts.SyntaxKind.ExportKeyword);

export function buildActionCatalog(root: string): ActionEntry[] {
  const config = ts.getParsedCommandLineOfConfigFile(path.join(root, 'tsconfig.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
  if (!config) {
    throw new Error('tsconfig.json could not be read');
  }
  const program = ts.createProgram({ rootNames: config.fileNames.filter(f => f.includes('/src/')), options: { ...config.options, noEmit: true } });
  const checker = program.getTypeChecker();
  const entries: ActionEntry[] = [];

  for (const file of program.getSourceFiles()) {
    const relative = path.relative(root, file.fileName).split(path.sep).join('/');
    if (!relative.startsWith('src/') || relative.endsWith('.test.ts') || !isUseServer(file)) {
      continue;
    }
    const feature = /^src\/features\/([^/]+)\//.exec(relative)?.[1] ?? 'server';
    const line = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;

    // Every action definition in the file, exported or wrapped by an exported function
    const defined = new Map<string, ActionEntry>();
    for (const statement of file.statements) {
      if (!ts.isVariableStatement(statement)) {
        continue;
      }
      for (const declaration of statement.declarationList.declarations) {
        const call = declaration.initializer;
        if (!call || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || !(call.expression.text in KINDS)) {
          continue;
        }
        const definition = call.arguments[0];
        if (!definition || !ts.isObjectLiteralExpression(definition)) {
          continue;
        }
        const kind = KINDS[call.expression.text as keyof typeof KINDS];
        const name = str(literal(checker, definition, 'name'));
        if (!name) {
          throw new Error(`${relative}:${line(declaration)} defines an action without a literal name`);
        }
        const variable = declaration.name.getText(file);
        defined.set(variable, {
          id: name,
          name,
          kind,
          feature,
          scope: kind === 'staff' ? str(literal(checker, definition, 'scope')) : kind,
          permission: str(literal(checker, definition, 'permission')),
          idempotent: literal(checker, definition, 'idempotent') === true,
          // Set below when an exported function wraps it
          exportName: exported(statement) ? variable : '',
          file: relative,
          line: line(declaration),
          input: handlerInput(checker, call.arguments[1]),
        });
      }
    }

    for (const statement of file.statements) {
      if (!ts.isFunctionDeclaration(statement) || !statement.name || !exported(statement)) {
        continue;
      }
      const exportName = statement.name.text;
      // `export async function saveX(call) { return refreshing(save)(call); }` is the action `save`
      const wrapped: ActionEntry[] = [];
      const visit = (node: ts.Node) => {
        if (ts.isIdentifier(node) && defined.has(node.text) && !wrapped.includes(defined.get(node.text)!)) {
          wrapped.push(defined.get(node.text)!);
        }
        ts.forEachChild(node, visit);
      };
      if (statement.body) {
        visit(statement.body);
      }
      if (wrapped.length === 1 && !wrapped[0]!.exportName) {
        wrapped[0]!.exportName = exportName;
        continue;
      }
      entries.push({
        id: `${feature}.fn.${exportName}`,
        name: exportName,
        kind: 'function',
        feature,
        scope: null,
        permission: null,
        idempotent: false,
        exportName,
        file: relative,
        line: line(statement),
        input: statement.parameters.map((p) => {
          const type = checker.getTypeAtLocation(p);
          return { name: p.name.getText(file), type: typeText(checker, type, p), optional: Boolean(p.questionToken || p.initializer) };
        }),
      });
    }
    // An action no export reaches can't be called: leave it out
    entries.push(...[...defined.values()].filter(entry => entry.exportName));
  }
  return entries.sort((a, b) => a.feature.localeCompare(b.feature) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}
