import { lex } from "./lexer";
import { parse } from "./syntax";

/** A safe replacement for a final JavaScript-style return in a TLPS document. */
export function returnSelector(text: string, offset: number):
  { start: number; end: number; name: string } | undefined {
  const tokens = lex(text).filter((token) =>
    !["WHITESPACE", "LINE_COMMENT", "BLOCK_COMMENT"].includes(token.kind));
  const index = tokens.findIndex((token) => token.span.start === offset);
  if (index < 0 || tokens[index].kind !== "IDENT" || tokens[index].text !== "return") return;
  const name = tokens[index + 1];
  if (name?.kind !== "IDENT") return;
  if (!/^[ \t]+$/.test(text.slice(tokens[index].span.end, name.span.start))) return;
  let next = index + 2;
  if (tokens[next]?.kind === ";") {
    if (!/^[ \t]*$/.test(text.slice(name.span.end, tokens[next].span.start))) return;
    next++;
  }
  if (tokens[next]?.kind !== "EOF") return;
  const tree = parse(text.slice(0, offset));
  if (tree.root.error) return;
  if (tree.root.children.some((node) => node.kind === "default-declaration")) return;
  const declared = tree.root.children.some((node) =>
    node.kind === "const-declaration" && node.children[1]?.token?.text === name.text && !node.error);
  if (!declared) return;
  return { start: offset, end: tokens[next - 1].span.end, name: name.text };
}

/** Keep engine messages available to code actions while explaining them in the editor. */
export function diagnosticMessage(text: string, start: number, message: string, end = start): string {
  if (message === "expected declaration") {
    const word = /^[A-Za-z_][A-Za-z_0-9]*/.exec(text.slice(start))?.[0];
    if (word === "return") {
      return "TLPS does not support 'return' statements. To select a constant for decoding, end the document with 'default name;' using an earlier const name. Remove the return statement if no default is needed.";
    }
    if (word && ["let", "var", "export", "import", "function", "module"].includes(word)) {
      return `'${word}' is not a TLPS declaration. Define data with 'const name = value;'. TLPS documents can also contain struct, type, enum, and a final default declaration.`;
    }
    return "Expected a top-level TLPS declaration. Start with 'const name = value;', 'struct', 'type', or 'enum'. Use 'default name;' as the final declaration to select an earlier constant.";
  }
  const selected = text.slice(start, end);
  if (/^[A-Za-z_][A-Za-z_0-9]*$/.test(selected)) {
    if (message === "unknown type") message = `unknown type "${selected}"`;
    else if (message === "unknown struct field") message = `field "${selected}" is not defined in the struct`;
  }
  const guidance: Array<[RegExp, string]> = [
    [/^expected value$|^missing value$|^expected literal value/, "Supply a literal such as a string, number, boolean, array, or object, or reference an earlier const."],
    [/^missing IDENTIFIER$|^expected identifier$/, "Add an identifier at this position, such as the name of a declaration."],
    [/^missing :$|^expected object key$/, "Object entries use 'key: value'. Struct entries use 'field = value'."],
    [/^missing =$|^expected ':' or '=' in struct field$/, "Check the declaration separator. Constants use 'const name = value;' and struct fields use 'name: type' or 'name = value'."],
    [/^missing [}\]]$/, "Add the matching closing delimiter and check the surrounding collection or declaration."],
    [/^missing ,$|^expected ',' between/, "Separate array elements and object or struct entries with commas."],
    [/^expected ';' or '}'|^enum members require semicolon separators/, "Separate struct fields or enum members with semicolons."],
    [/^expected type expression$|^expected type name$|^missing type expression$/, "Supply a type such as 'string', 'int32', or a declared type name."],
    [/^reference must name an earlier const$/, "Declare the referenced constant before using it, or correct its name."],
    [/^default target must refer to an earlier const$/, "Use 'default name;' after the const declaration named 'name'."],
    [/^default declaration must be final$/, "Move the default declaration after all other declarations and keep only one."],
    [/^duplicate (declaration|struct field|object key|enum member|enum value|union branch)/, "Remove or rename the duplicate entry. Check the related location if one is shown."],
    [/^unknown (type|struct type|type constructor)(?: "|$)/, "Correct the name or declare the type before using it."],
    [/^unknown struct field$|^field .+ not (defined|in)/, "Check the field name against the struct declaration."],
    [/^missing required struct field$|^missing required field/, "Add the required field to the struct value or provide a default in the struct declaration."],
    [/^value does not match its type$/, "Change the value to match the declared type, or correct the type annotation."],
    [/^value matches no union branch$|^value matches multiple union branches$/, "Adjust the value or union types so exactly one branch matches."],
    [/^discriminator is required$|^discriminator must be a quoted first object key$|^discriminator must be a string$|^unknown discriminator label$|^discriminator does not match value$/, 'Use a quoted first key \"$type\" with a valid branch name, and make the remaining fields match that branch.'],
    [/^value is not a declared enum member$/, "Use a literal declared by the enum."],
    [/^empty (array|map|collection) requires contextual type$/, "Add a type annotation so TLPS can determine the empty collection's type."],
    [/^unterminated string literal$/, "Close the string with a double quote and escape any quotes inside it."],
    [/^unterminated block comment$/, "Close the block comment with '*/'."],
    [/^unknown escape sequence$|^truncated escape sequence$|^truncated numeric escape$|^invalid numeric escape$|^numeric escape is not a Unicode scalar value$/, "Use a supported string escape or a valid Unicode escape."],
    [/^unescaped control character in string literal$/, "Use an escape such as '\\n' or '\\t' inside the string."],
    [/^illegal character$/, "Remove the unsupported character or put it inside a double-quoted string."],
    [/^invalid number/, "Use a decimal number, optionally with a fractional part or exponent."],
    [/^number cannot be represented by type$/, "Use a number within the declared type's range or choose a suitable type."],
    [/^optional (may only|cannot contain|field cannot)|^optional type is only valid/, "Use optional<T> only as an outer struct field type, without a default."],
    [/^invalid type constructor arity$/, "Check the number of type arguments for the type constructor."],
  ];
  const hint = guidance.find(([pattern]) => pattern.test(message))?.[1];
  return hint ? `${message}. ${hint}` : message;
}
