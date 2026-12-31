# TLPS for Python

The Python binding supports Python 3.9 or newer and uses the TLPS C shared
library. From a repository checkout, build the library and install the package.

```sh
make build-c-shared
python3 -m pip install -e bindings/python
```

The binding locates the shared library in `build/c-shared/` in the checkout.

## Parsing

```python
from tlps import loads

config = loads('const host = "localhost"; const port = 8080;')
print(config["host"])
print(config["port"].to_int())
```

`loads` returns dictionaries, lists, and scalar values. Numbers are
`Number` instances that retain their exact spelling and support checked
conversions such as `to_int()` and `to_float64()`.

## Documents and typed conversion

Use a context manager to inspect a document or decode a value into a
dataclass. Close documents before closing their context.

```python
from dataclasses import dataclass
from tlps import Context, decode

@dataclass
class Server:
    host: str
    port: int

with Context() as context:
    with context.parse('const server = {host: "localhost", port: 8080};') as document:
        server = decode(document.value("server"), Server)
        print(server.host, server.port)
```

`Document.to_python()` converts the complete document to a Python mapping.
`decode` also supports standard typing containers.

## Encoding

```python
from dataclasses import dataclass
from tlps import dumps, dumps_default

@dataclass
class Config:
    allow: list[str]
    dependencies: dict[str, str]

source = dumps_default("config", Config([], {}))
ordinary = dumps({"enabled": True}, name="config")
```

`dumps` encodes one named constant. `dumps_default` also selects it as the
default. Dataclass field hints and the optional `type_hint` argument supply
element types for empty collections. Unknown element types use `any`.
Nested empty collections may introduce helper constants. To select a default
when re-encoding an existing document, use `document.encode(default_name="config")`.
