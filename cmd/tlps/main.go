package main

import "os"

var (
	buildVersion         = "v0.3.3"
	specificationVersion = "v0.3.0"
	apiRevision          = "08e63464f017b2f521098becf9a84275fdcac49a"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}
