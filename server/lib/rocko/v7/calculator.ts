export interface CalculatorResult {
  ok: boolean;
  value?: number;
  error?: string;
  formatted?: string;
}

type Token =
  | { type: "number"; value: number }
  | { type: "op"; value: string }
  | { type: "name"; value: string }
  | { type: "end" };

const FUNCTIONS: Record<string, (value: number) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  log: Math.log10,
  ln: Math.log,
  exp: Math.exp,
};

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < expression.length) {
    const char = expression[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      let raw = "";
      while (index < expression.length && /[0-9._]/.test(expression[index])) {
        raw += expression[index] === "_" ? "" : expression[index];
        index += 1;
      }
      if (expression[index] === "e" || expression[index] === "E") {
        raw += expression[index];
        index += 1;
        if (expression[index] === "+" || expression[index] === "-") {
          raw += expression[index];
          index += 1;
        }
        while (index < expression.length && /[0-9]/.test(expression[index])) {
          raw += expression[index];
          index += 1;
        }
      }
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new Error("Invalid number.");
      tokens.push({ type: "number", value });
      continue;
    }
    if (/[a-zA-Z]/.test(char)) {
      let name = "";
      while (index < expression.length && /[a-zA-Z]/.test(expression[index])) {
        name += expression[index];
        index += 1;
      }
      tokens.push({ type: "name", value: name.toLowerCase() });
      continue;
    }
    if ("+-*/%^()".includes(char)) {
      tokens.push({ type: "op", value: char });
      index += 1;
      continue;
    }
    if (char === ",") {
      throw new Error("Only one-argument functions are supported.");
    }
    throw new Error(`Unexpected character: ${char}`);
  }
  tokens.push({ type: "end" });
  return tokens;
}

class Parser {
  private index = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.index];
  }

  private next(): Token {
    const token = this.tokens[this.index];
    this.index += 1;
    return token;
  }

  private matchOp(value: string): boolean {
    const token = this.peek();
    if (token.type === "op" && token.value === value) {
      this.next();
      return true;
    }
    return false;
  }

  parse(): number {
    const value = this.expression();
    if (this.peek().type !== "end") throw new Error("Unexpected input.");
    return value;
  }

  private expression(): number {
    let value = this.term();
    while (true) {
      if (this.matchOp("+")) value += this.term();
      else if (this.matchOp("-")) value -= this.term();
      else return value;
    }
  }

  private term(): number {
    let value = this.power();
    while (true) {
      if (this.matchOp("*")) value *= this.power();
      else if (this.matchOp("/")) value /= this.power();
      else if (this.matchOp("%")) value %= this.power();
      else return value;
    }
  }

  private power(): number {
    const base = this.unary();
    if (this.matchOp("^")) return base ** this.power();
    return base;
  }

  private unary(): number {
    if (this.matchOp("+")) return this.unary();
    if (this.matchOp("-")) return -this.unary();
    return this.primary();
  }

  private primary(): number {
    const token = this.next();
    if (token.type === "number") return token.value;
    if (token.type === "op" && token.value === "(") {
      const value = this.expression();
      if (!this.matchOp(")")) throw new Error("Missing closing parenthesis.");
      return value;
    }
    if (token.type === "name") {
      const fn = FUNCTIONS[token.value];
      if (!fn) throw new Error(`Unknown function: ${token.value}`);
      if (!this.matchOp("(")) throw new Error(`Expected '(' after ${token.value}.`);
      const value = this.expression();
      if (!this.matchOp(")")) throw new Error("Missing closing parenthesis.");
      return fn(value);
    }
    throw new Error("Expected a number, function or parenthesis.");
  }
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value)) return value.toLocaleString("en-US");
  return Number(value.toPrecision(12)).toLocaleString("en-US", {
    maximumFractionDigits: 12,
  });
}

export function calculate(expression: string): CalculatorResult {
  const clean = expression.trim().replace(/\s+/g, " ");
  if (!clean) return { ok: false, error: "Expression is empty." };
  if (clean.length > 240) return { ok: false, error: "Expression is too long." };
  if (/[a-zA-Z]{2,}/.test(clean.replace(/sqrt|abs|round|floor|ceil|sin|cos|tan|log|ln|exp/gi, ""))) {
    return { ok: false, error: "Unsupported identifier." };
  }
  try {
    const value = new Parser(tokenize(clean)).parse();
    if (!Number.isFinite(value)) {
      return { ok: false, error: "Result is not a finite number." };
    }
    return { ok: true, value, formatted: formatNumber(value) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not calculate that.",
    };
  }
}
