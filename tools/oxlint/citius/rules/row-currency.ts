import type { SourceCode } from "@oxlint/plugins";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import {
  type AstNode,
  initializerOf,
  memberName,
  resolveVariable,
  staticText,
  unwrap,
} from "../shared/ast.ts";
import { holdsAt } from "../shared/holds.ts";

/** The amounts that sit beside a `currency` on the same row: expenses, approvals and bookings. */
const ROW_AMOUNTS = new Set([
  "amount",
  "cardAmount",
  "cashAmount",
  "epayAmount",
  "paidAmount",
  "refundAmount",
  "totalAmount",
]);
const MONEY_FORMATTER = /^(?:format)?(?:Money|Inr|INR|Rupees|Currency|Amount)$|^(?:money|inr|rupees)$/;
const RUPEE_BEFORE = /(?:₹|\bINR|\bRs\.?)\s*$/;

const INVOICE_AMOUNT = /\.(?:balance|expected|received)Amount\b/;

/**
 * `data.amount` beside a list of `data`'s invoices is what those invoices come to. Invoices are
 * always in rupees and carry no currency, so there is none to pass.
 */
function isInvoiceTotal(sourceCode: SourceCode, holder: AstNode) {
  const node = unwrap(holder);
  const variable = node.type === "Identifier" ? resolveVariable(sourceCode, node) : null;
  return Boolean(
    variable?.references.some(({ identifier }) => {
      // From `data` in `data.rows.slice(0, 5).map((invoice) => ...)` out to the whole of it.
      let whole: AstNode = identifier;
      while (
        (whole.parent?.type === "MemberExpression" && whole.parent.object === whole) ||
        (whole.parent?.type === "CallExpression" && whole.parent.callee === whole)
      ) {
        whole = whole.parent;
      }
      return whole.type === "CallExpression" && INVOICE_AMOUNT.test(sourceCode.getText(whole));
    })
  );
}

/** The amount field a value was read from, through arithmetic, `??` and `const { amount } = row`. */
function amountField(sourceCode: SourceCode, value: AstNode, depth = 0): string | null {
  const node = unwrap(value);
  if (depth > 4) {
    return null;
  }
  switch (node.type) {
    case "MemberExpression": {
      const name = memberName(sourceCode, node);
      const isOwn =
        name && ROW_AMOUNTS.has(name) && !isInvoiceTotal(sourceCode, node.object);
      return isOwn ? name : null;
    }
    case "BinaryExpression":
    case "LogicalExpression":
      return amountField(sourceCode, node.left, depth + 1);
    case "CallExpression": {
      const inner = memberName(sourceCode, node.callee)?.startsWith("to")
        ? unwrap(node.callee)
        : null;
      const from = inner?.type === "MemberExpression" ? inner.object : node.arguments[0];
      return from ? amountField(sourceCode, from, depth + 1) : null;
    }
    case "Identifier": {
      const variable = resolveVariable(sourceCode, node);
      const initializer = initializerOf(variable);
      if (initializer) {
        return amountField(sourceCode, initializer, depth + 1);
      }
      const declaration = variable?.defs[0]?.node;
      const isTakenApart =
        declaration?.type === "VariableDeclarator" && declaration.id.type === "ObjectPattern";
      return isTakenApart && ROW_AMOUNTS.has(node.name) ? node.name : null;
    }
    default:
      return null;
  }
}

/** The name a formatter was exported with, so `import { formatMoney as money }` changes nothing. */
function formatterName(sourceCode: SourceCode, callee: AstNode) {
  const node = unwrap(callee);
  if (node.type !== "Identifier") {
    return null;
  }
  const definition = resolveVariable(sourceCode, node)?.defs[0];
  const imported = definition?.node.type === "ImportSpecifier" ? definition.node.imported : null;
  return imported?.type === "Identifier" ? imported.name : node.name;
}

function isRupeeFormat(sourceCode: SourceCode, value: AstNode): boolean {
  const node = unwrap(value);
  if (node.type === "Identifier") {
    const initializer = initializerOf(resolveVariable(sourceCode, node));
    return initializer ? isRupeeFormat(sourceCode, initializer) : false;
  }
  const options =
    node.type === "NewExpression" && memberName(sourceCode, node.callee) === "NumberFormat"
      ? node.arguments[1]
      : null;
  return (
    options?.type === "ObjectExpression" &&
    options.properties.some(
      (property) =>
        property.type === "Property" &&
        property.key.type === "Identifier" &&
        property.key.name === "currency" &&
        staticText(sourceCode, property.value) === "INR"
    )
  );
}

const CURRENCY = /\bcurrency\b/i;

/** `row.currency === "INR"` has just been asked, or `case "INR":` was reached. */
function isInRupees(sourceCode: SourceCode, place: AstNode) {
  const isCurrency = (value: AstNode) => {
    const node = unwrap(value);
    const made =
      node.type === "Identifier" ? initializerOf(resolveVariable(sourceCode, node)) : null;
    return CURRENCY.test(sourceCode.getText(made ?? node)) || CURRENCY.test(sourceCode.getText(node));
  };
  let around: AstNode | null | undefined = place;
  while (around) {
    if (around.type === "SwitchCase" && around.parent?.type === "SwitchStatement") {
      const isRupees = around.test && staticText(sourceCode, around.test) === "INR";
      if (isRupees && isCurrency(around.parent.discriminant)) {
        return true;
      }
    }
    around = around.parent;
  }
  return holdsAt(sourceCode, place, (test, outcome) => {
    if (test.type !== "BinaryExpression") {
      // A row without a currency is in rupees.
      return !outcome && test.type === "MemberExpression" && isCurrency(test);
    }
    const sides = [test.left, test.right];
    const isAsked =
      sides.some((side) => staticText(sourceCode, side) === "INR") && sides.some(isCurrency);
    return isAsked && test.operator === (outcome ? "===" : "!==");
  });
}

export const rowCurrencyRule = guardRule(
  {
    docs: { description: "An amount is shown in the currency of its own row." },
    messages: {
      fixedCurrency:
        "`{{field}}` has a currency of its own, and this shows it in rupees whatever it is. Pass the row's currency: `formatMoney(row.{{field}}, row.currency)` from convex/lib/money.ts, or formatMoneyByCurrency for a total. See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  (path) => path !== "convex/lib/money.ts",
  ({ context, report }) => {
    function flag(amount: AstNode, node: AstNode) {
      const field = amountField(context.sourceCode, amount);
      if (field && !isInRupees(context.sourceCode, node)) {
        const data = { field, page: GUARDS_PAGE };
        report({ data, guard: "row-currency", messageId: "fixedCurrency", node });
      }
    }
    return {
      BinaryExpression(node) {
        const sign = node.operator === "+" ? staticText(context.sourceCode, node.left) : null;
        if (sign && RUPEE_BEFORE.test(sign)) {
          flag(node.right, node);
        }
      },
      CallExpression(node) {
        const [amount, currency] = node.arguments;
        if (!amount) {
          return;
        }
        const name = formatterName(context.sourceCode, node.callee);
        if (name && MONEY_FORMATTER.test(name)) {
          if (!currency || staticText(context.sourceCode, currency) === "INR") {
            flag(amount, node);
          }
          return;
        }
        const callee = unwrap(node.callee);
        if (
          callee.type === "MemberExpression" &&
          memberName(context.sourceCode, callee) === "format" &&
          isRupeeFormat(context.sourceCode, callee.object)
        ) {
          flag(amount, node);
        }
      },
      JSXExpressionContainer(node) {
        if (node.parent?.type !== "JSXElement" && node.parent?.type !== "JSXFragment") {
          return;
        }
        const siblings = node.parent.children;
        const before = siblings[siblings.indexOf(node) - 1];
        if (before?.type === "JSXText" && RUPEE_BEFORE.test(before.value)) {
          flag(node.expression, node);
        }
      },
      ObjectExpression(node) {
        const values = new Map<string, AstNode>();
        for (const property of node.properties) {
          if (property.type === "Property" && property.key.type === "Identifier") {
            values.set(property.key.name, property.value);
          }
        }
        const currency = values.get("currency");
        const amount = values.get("amount") ?? values.get("value");
        if (currency && amount && staticText(context.sourceCode, currency) === "INR") {
          flag(amount, node);
        }
      },
      TemplateLiteral(node) {
        for (const [index, expression] of node.expressions.entries()) {
          if (RUPEE_BEFORE.test(node.quasis[index]?.value.cooked ?? "")) {
            flag(expression, node);
          }
        }
      },
    };
  }
);
