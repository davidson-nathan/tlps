package tlps_test

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"testing"

	tlps "github.com/davidson-nathan/tlps/go"
)

// captureStdout runs fn with os.Stdout redirected to a pipe and returns exactly
// the bytes fn wrote. Callers must not run in parallel because os.Stdout is
// process-wide.
func captureStdout(t *testing.T, fn func(*testing.T)) string {
	t.Helper()

	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatalf("create stdout pipe: %v", err)
	}
	original := os.Stdout
	os.Stdout = writer
	defer func() {
		os.Stdout = original
	}()

	fn(t)

	if err := writer.Close(); err != nil {
		t.Fatalf("close stdout writer: %v", err)
	}
	output, err := io.ReadAll(reader)
	if err != nil {
		t.Fatalf("read stdout: %v", err)
	}
	if err := reader.Close(); err != nil {
		t.Fatalf("close stdout reader: %v", err)
	}
	return string(output)
}

// runReadmeBasicUsage mirrors the root README Quick Start Basic Usage program.
func runReadmeBasicUsage(t *testing.T) {
	t.Helper()

	var config struct {
		Host     string   `tlps:"host"`
		Port     int      `tlps:"port"`
		Debug    bool     `tlps:"debug"`
		Features []string `tlps:"features"`
	}

	data := `
		const host = "localhost";
		const port = 8080;
		const debug = true;
		const features = ["auth", "logging"];
	`

	if err := tlps.Unmarshal([]byte(data), &config); err != nil {
		t.Fatalf("Unmarshal: %v", err)
	}

	fmt.Printf("Host: %s\n", config.Host)
	fmt.Printf("Port: %d\n", config.Port)
}

// runReadmeFileParsing mirrors the root README File Parsing program.
func runReadmeFileParsing(t *testing.T) {
	t.Helper()

	path := filepath.Join(t.TempDir(), "project.tlps")
	if err := os.WriteFile(path, []byte(`const name = "demo";`), 0600); err != nil {
		t.Fatalf("write example input: %v", err)
	}
	doc, err := tlps.ParseFileWithLimits(path, tlps.DefaultLimits())
	if err != nil {
		t.Fatalf("ParseFileWithLimits: %v", err)
	}
	var config struct {
		Name string `tlps:"name"`
	}
	if err := doc.Decode(&config); err != nil {
		t.Fatalf("Decode: %v", err)
	}
	fmt.Println(config.Name)
}

// runReadmeAnonymousFields mirrors the root README anonymous-fields program.
func runReadmeAnonymousFields(t *testing.T) {
	t.Helper()

	type Base struct {
		Host string `tlps:"host"`
	}
	type Config struct {
		Base
		Port int `tlps:"port"`
	}

	var config struct {
		Config Config `tlps:"config"`
	}
	if err := tlps.Unmarshal([]byte(`const config = { base: { host: "localhost" }, port: 8080 };`), &config); err != nil {
		t.Fatalf("Unmarshal: %v", err)
	}
	fmt.Printf("%s %d\n", config.Config.Host, config.Config.Port)
}

// runReadmeCycleRejection mirrors the root README cycle-rejection program.
func runReadmeCycleRejection(t *testing.T) {
	t.Helper()

	type Node struct {
		Next *Node `tlps:"next"`
	}

	node := &Node{}
	node.Next = node
	_, err := tlps.Marshal(struct {
		Node *Node `tlps:"node"`
	}{Node: node})
	fmt.Println(err)
}

// runSpecificationAPIExample mirrors the Complete API example in the TLPS
// language specification.
func runSpecificationAPIExample(t *testing.T) {
	t.Helper()

	doc, err := tlps.Parse([]byte(`
type Port = uint16;
struct Server { host: string = "localhost"; port: Port = 80 }
const server = Server!{host = "edge", extra = true};
default server;
`))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}

	fmt.Println(doc.Names())
	name, _ := doc.DefaultName()
	fmt.Println(name)
	encoded, err := doc.Marshal()
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	fmt.Print(string(encoded))
}

func TestDocumentationExamplesExactStdout(t *testing.T) {
	tests := []struct {
		name string
		run  func(*testing.T)
		want string
	}{
		{
			name: "README Quick Start Basic Usage",
			run:  runReadmeBasicUsage,
			want: "Host: localhost\nPort: 8080\n",
		},
		{
			name: "README File Parsing",
			run:  runReadmeFileParsing,
			want: "demo\n",
		},
		{
			name: "README Anonymous fields",
			run:  runReadmeAnonymousFields,
			want: "localhost 8080\n",
		},
		{
			name: "README Cycle rejection",
			run:  runReadmeCycleRejection,
			want: "tlps: cannot marshal cyclic value\n",
		},
		{
			name: "specification Complete API example",
			run:  runSpecificationAPIExample,
			want: `[server]
server
type Port = uint16;
struct Server {
    host: string = "localhost";
    port: Port = 80;
};
const server = Server!{host = "edge", port = 80, extra = true};
default server;
`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := captureStdout(t, tt.run); got != tt.want {
				t.Fatalf("stdout mismatch\ngot:\n%q\nwant:\n%q", got, tt.want)
			}
		})
	}
}
