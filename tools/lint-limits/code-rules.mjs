import { TEST_FILES } from './test-clocks.mjs';

// Zwei eigene Regeln für Verstöße, die fertige Regeln nicht kennen: verschluckte Ablehnungen und Geld mit Kommazahl
// (.claude/rules/typescript.md). Beide gelten nur für Code, nicht für Tests: Dort scheitert Aufräumen absichtlich still,
// und Tests zeigen gerade, dass ein Betrag mit Komma abgewiesen wird. Nicht gesehen werden Umwege über Variablen,
// Beträge ohne Geldwort im Namen (`total * 1.19`), `catch { return undefined; }`, Zuhörer wie
// `.on('error', () => {})`, Ersatzwerte, die in einer Liste oder als `false` verschwinden, und Handler, die nur
// protokollieren. Ob der Kommentar wirklich einen Grund nennt, bleibt Sache der Prüfung.

const isFunction = (node) =>
  node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';
const isNothing = (node) =>
  !node ||
  (node.type === 'Identifier' && node.name === 'undefined') ||
  (node.type === 'Literal' && node.value === null && node.raw === 'null') ||
  (node.type === 'UnaryExpression' && node.operator === 'void' && node.argument.type === 'Literal');

// Was der Handler liefert, wenn er sonst nichts tut: `empty` ohne Wert, `nothing` für undefined, null oder void 0.
function emptiness({ body }) {
  if (body.type !== 'BlockStatement') return isNothing(body) ? 'nothing' : undefined;
  const [first] = body.body;
  if (first === undefined) return 'empty';
  if (first.type !== 'ReturnStatement' || !isNothing(first.argument)) return undefined;
  return first.argument ? 'nothing' : 'empty';
}

// Die Funktion, die eine Ablehnung bekommt: `x.catch(hier)` oder `x.then(…, hier)`.
function rejectionHandler({ callee, arguments: args }) {
  if (callee.type !== 'MemberExpression' || callee.computed) return undefined;
  if (callee.property.name === 'catch') return args[0];
  return callee.property.name === 'then' ? args[1] : undefined;
}

function resultIsRead(call) {
  const { parent } = call;
  if (parent.type === 'AwaitExpression' || parent.type === 'ChainExpression')
    return resultIsRead(parent);
  if (parent.type === 'MemberExpression' && parent.property.name === 'finally')
    return resultIsRead(parent.parent);
  if (parent.type === 'UnaryExpression' && parent.operator === 'void') return false;
  return parent.type !== 'ExpressionStatement';
}

function statementOf(node) {
  let current = node;
  while (!/(?:Statement|Declaration)$/.test(current.type) && current.parent)
    current = current.parent;
  return /^Export/.test(current.parent?.type) ? current.parent : current;
}

// Kommentare über der Anweisung, ohne eine Bemerkung am Zeilenende der Anweisung davor.
function commentsAbove(statement, sourceCode) {
  return sourceCode.getCommentsBefore(statement).filter((comment) => {
    const before = sourceCode.getTokenBefore(comment);
    return before === null || before.value === '{' || before.loc.end.line < comment.loc.start.line;
  });
}

const noSwallowedRejection = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      swallowed:
        'Diese Ablehnung verschwindet spurlos. Den Fehler melden oder behandeln; ist er wirklich egal, steht der Grund ' +
        'als Kommentar im Block oder direkt über der Anweisung.',
    },
  },
  create({ report, sourceCode }) {
    return {
      CallExpression(call) {
        const handler = rejectionHandler(call);
        if (!isFunction(handler)) return;
        const empty = emptiness(handler);
        if (empty === undefined || (empty === 'nothing' && resultIsRead(call))) return;
        const explained =
          sourceCode.getCommentsInside(handler).length > 0 ||
          commentsAbove(statementOf(call), sourceCode).length > 0;
        if (!explained) report({ node: handler, messageId: 'swallowed' });
      },
    };
  },
};

// Mit Wortgrenze: `priceCents` und `price_cents`, aber nicht `recentSeconds` oder `percentShare`.
const CENTS = /(?:(?:^|[^a-zA-Z])cents|Cents|CENTS)$/;
const MONEY =
  /(?:^|[^a-zA-Z])cents|Cents(?![a-z])|CENTS|[pP]rice|PRICE|[aA]mount|AMOUNT|[pP]reis|PREIS|[bB]etrag|BETRAG/;

const CALCULATE = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => a / b,
};
// Der Wert einer Zahl im Quelltext, auch mit Vorzeichen, hinter einem Typ oder als kleine Rechnung wie `1 + 0.19`.
function numberOf(node) {
  if (node?.type === 'Literal') return typeof node.value === 'number' ? node.value : undefined;
  if (node?.type === 'TSAsExpression' || node?.type === 'TSSatisfiesExpression')
    return numberOf(node.expression);
  if (node?.type === 'UnaryExpression' && node.operator === '-') {
    const value = numberOf(node.argument);
    return value === undefined ? undefined : -value;
  }
  if (node?.type !== 'BinaryExpression') return undefined;
  const left = numberOf(node.left);
  const right = numberOf(node.right);
  return left === undefined || right === undefined
    ? undefined
    : CALCULATE[node.operator]?.(left, right);
}
function isDecimal(node) {
  const value = numberOf(node);
  return value !== undefined && !Number.isInteger(value);
}

function namesMoney(node, visitorKeys) {
  if (node.type === 'Identifier') return MONEY.test(node.name);
  return (visitorKeys[node.type] ?? [])
    .flatMap((key) => node[key] ?? [])
    .some((child) => namesMoney(child, visitorKeys));
}

function nameOf(node) {
  if (node.type === 'MemberExpression') return nameOf(node.property);
  return node.type === 'Identifier' ? node.name : String(node.value ?? '');
}

const noDecimalMoney = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      decimal:
        'Geld ist eine Ganzzahl in Cent. Prozentsätze als Basispunkte rechnen (1900 statt 0.19), wie in ' +
        'packages/core/src/price.ts.',
    },
  },
  create({ report, sourceCode: { visitorKeys } }) {
    const checkCalculation = (node) => {
      const { left, right } = node;
      if (!/^[-+*/]=?$/.test(node.operator)) return false;
      const mixes =
        (isDecimal(left) && namesMoney(right, visitorKeys)) ||
        (isDecimal(right) && namesMoney(left, visitorKeys));
      if (mixes) report({ node, messageId: 'decimal' });
      return mixes;
    };
    const checkValue = (node, target, value) => {
      if (isDecimal(value) && CENTS.test(nameOf(target))) report({ node, messageId: 'decimal' });
    };
    return {
      BinaryExpression: checkCalculation,
      AssignmentExpression: (node) => {
        if (!checkCalculation(node)) checkValue(node, node.left, node.right);
      },
      AssignmentPattern: (node) => checkValue(node, node.left, node.right),
      VariableDeclarator: (node) => checkValue(node, node.id, node.init),
      Property: (node) => checkValue(node, node.key, node.value),
      PropertyDefinition: (node) => checkValue(node, node.key, node.value),
    };
  },
};

export function codeRulesConfig() {
  return {
    files: ['**/*.{ts,mts,cts,tsx,mjs,cjs}'],
    ignores: TEST_FILES,
    plugins: {
      fluvo: {
        rules: {
          'no-swallowed-rejection': noSwallowedRejection,
          'no-decimal-money': noDecimalMoney,
        },
      },
    },
    rules: { 'fluvo/no-swallowed-rejection': 'error', 'fluvo/no-decimal-money': 'error' },
  };
}
