/**
 * Small, dependency-free arithmetic evaluator. No `eval`, no globals:
 * numbers, + - * / % ** and parentheses only.
 */
const MAX_INPUT = 300;

interface Token {
  kind: "number" | "op";
  value: string;
}

function tokenize(raw: string): Token[] {
  const input = raw
    .replace(/[×✕x]/gi, "*")
    .replace(/[÷]/g, "/")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .trim();
  if (!input) throw new Error("The expression is empty.");
  if (input.length > MAX_INPUT) throw new Error("The expression is too long.");

  const tokens: Token[] = [];
  let index = 0;
  while (index < input.length) {
    const char = input[index] ?? "";
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      let end = index;
      while (end < input.length && /[0-9.]/.test(input[end] ?? "")) end += 1;
      if ((input[end] ?? "").toLowerCase() === "e") {
        let exponentEnd = end + 1;
        if (/[+-]/.test(input[exponentEnd] ?? "")) exponentEnd += 1;
        if (/[0-9]/.test(input[exponentEnd] ?? "")) {
          end = exponentEnd;
          while (end < input.length && /[0-9]/.test(input[end] ?? "")) end += 1;
        }
      }
      const value = input.slice(index, end);
      if (!/^\d*\.?\d+(?:[eE][+-]?\d+)?$/.test(value)) {
        throw new Error(`"${value}" is not a valid number.`);
      }
      tokens.push({ kind: "number", value });
      index = end;
      continue;
    }
    if (char === "*" && input[index + 1] === "*") {
      tokens.push({ kind: "op", value: "**" });
      index += 2;
      continue;
    }
    if ("+-*/%()".includes(char)) {
      tokens.push({ kind: "op", value: char });
      index += 1;
      continue;
    }
    throw new Error(`Unsupported character "${char}".`);
  }
  return tokens;
}

export function evaluateExpression(expression: string): number {
  const tokens = tokenize(expression);
  let position = 0;

  const peek = (): Token | undefined => tokens[position];
  const take = (value?: string): Token => {
    const token = tokens[position];
    if (!token) throw new Error("The expression ends unexpectedly.");
    if (value !== undefined && token.value !== value) {
      throw new Error(`Expected "${value}" but found "${token.value}".`);
    }
    position += 1;
    return token;
  };
  const isOp = (value: string): boolean => peek()?.kind === "op" && peek()?.value === value;

  const parsePrimary = (): number => {
    const token = peek();
    if (!token) throw new Error("The expression ends unexpectedly.");
    if (token.kind === "number") {
      take();
      return Number.parseFloat(token.value);
    }
    if (token.value === "(") {
      take("(");
      const value = parseExpression();
      take(")");
      return value;
    }
    throw new Error(`Unexpected "${token.value}".`);
  };

  const parseUnary = (): number => {
    if (isOp("+")) {
      take("+");
      return parseUnary();
    }
    if (isOp("-")) {
      take("-");
      return -parseUnary();
    }
    return parsePower();
  };

  const parsePower = (): number => {
    const base = parsePrimary();
    if (isOp("**")) {
      take("**");
      return base ** parseUnary();
    }
    return base;
  };

  const parseTerm = (): number => {
    let value = parseUnary();
    while (isOp("*") || isOp("/") || isOp("%")) {
      const operator = take().value;
      const right = parseUnary();
      if ((operator === "/" || operator === "%") && right === 0) {
        throw new Error("Division by zero.");
      }
      value =
        operator === "*" ? value * right : operator === "/" ? value / right : value % right;
    }
    return value;
  };

  const parseExpression = (): number => {
    let value = parseTerm();
    while (isOp("+") || isOp("-")) {
      const operator = take().value;
      const right = parseTerm();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  };

  const result = parseExpression();
  if (position !== tokens.length) {
    throw new Error(`Unexpected "${peek()?.value ?? ""}" after the expression.`);
  }
  if (!Number.isFinite(result)) throw new Error("The result is not a finite number.");
  return result;
}

export function formatNumber(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  return String(Number.parseFloat(value.toPrecision(12)));
}

export function calculate(expression: string): { value: string; expression: string } {
  const value = evaluateExpression(expression);
  return { value: formatNumber(value), expression: expression.trim() };
}
