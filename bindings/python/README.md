# TLPS for Python

The Python binding supports Python 3.9 or newer and uses the TLPS C shared
library. From a repository checkout, build the library and install the package.

```sh
make build-c-shared
python3 -m pip install -e bindings/python
```

The binding locates the shared library in `c/build-shared/` in the checkout.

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
