import { parse, TlpsNumber } from "@nathansan/tlps";

const document = parse("const answer = 42;");
try {
  const value = document.value("answer").scalar;
  if (!(value instanceof TlpsNumber)) throw new Error("Expected a number");
  console.log(value.toBigInt().toString());
} finally {
  document.close();
}
