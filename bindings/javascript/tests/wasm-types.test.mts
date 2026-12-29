import { init as rootInit } from "@nathansan/tlps";
import { init, decodeTyped, t, type Document } from "../wasm/entry.mjs";
const ready: Promise<void> = init();
const port: bigint = decodeTyped("const port = 8080;", t.struct({ port: t.uint16 })).port;
const tuple: readonly [string, bigint] = t.tuple(t.string, t.uint16).decode(["x", "1"]);
const choice: string | boolean = t.union(t.string, t.bool).decode(true);
void ready;
void port;
void tuple;
void choice;
declare const document: Document;
document.close();

const rootReady: Promise<void> = rootInit();
void rootReady;
