package main

import "os"

var (
	buildVersion         = "v0.3.1"
	specificationVersion = "v0.3.0"
	apiRevision          = "ff34bf2198bed34a1c8f35e80c29330a281b1600"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}
