package fuzz

import (
	"testing"
)

func FuzzParser(f *testing.F) {
	seeds, err := readCorpus(parserCorpusDir)
	if err != nil {
		f.Fatal(err)
	}
	for _, seed := range seeds {
		f.Add(seed.data)
	}
	f.Fuzz(func(t *testing.T, input string) {
		if err := checkParser(input); err != nil {
			t.Fatal(err)
		}
	})
}
