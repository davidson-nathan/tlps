package fuzz

import (
	"testing"
)

func FuzzMarshal(f *testing.F) {
	seeds, err := readCorpus(marshalCorpusDir)
	if err != nil {
		f.Fatal(err)
	}
	for _, seed := range seeds {
		f.Add(seed.data)
	}
	f.Fuzz(func(t *testing.T, number string) {
		if err := checkMarshal(number); err != nil {
			t.Fatal(err)
		}
	})
}
