package query

import (
	"math/big"
	"strconv"
	"strings"
)

type Number struct{ lexeme string }

func ParseNumber(s string) (Number, error) {
	if !validNumber(s) {
		return Number{}, strconv.ErrSyntax
	}
	return Number{lexeme: s}, nil
}

func (n Number) String() string { return n.lexeme }
func (n Number) rat() (*big.Rat, error) {
	if len(n.lexeme) > 10000 {
		return nil, strconv.ErrRange
	}
	if i := strings.IndexAny(n.lexeme, "eE"); i >= 0 {
		exponent, err := strconv.ParseInt(strings.ReplaceAll(n.lexeme[i+1:], "_", ""), 10, 32)
		if err != nil || exponent < -10000 || exponent > 10000 {
			return nil, strconv.ErrRange
		}
	}
	s := strings.ReplaceAll(n.lexeme, "_", "")
	r, ok := new(big.Rat).SetString(s)
	if !ok {
		return nil, strconv.ErrSyntax
	}
	return r, nil
}
func (n Number) Compare(other Number) (int, error) {
	a, err := n.rat()
	if err != nil {
		return 0, err
	}
	b, err := other.rat()
	if err != nil {
		return 0, err
	}
	return a.Cmp(b), nil
}
func (n Number) Add(other Number) (Number, error) {
	a, err := n.rat()
	if err != nil {
		return Number{}, err
	}
	b, err := other.rat()
	if err != nil {
		return Number{}, err
	}
	a.Add(a, b)
	return numberFromRat(a)
}
func numberFromRat(r *big.Rat) (Number, error) {
	den := new(big.Int).Set(r.Denom())
	two, five := 0, 0
	for new(big.Int).Mod(den, big.NewInt(2)).Sign() == 0 {
		den.Div(den, big.NewInt(2))
		two++
	}
	for new(big.Int).Mod(den, big.NewInt(5)).Sign() == 0 {
		den.Div(den, big.NewInt(5))
		five++
	}
	if den.Cmp(big.NewInt(1)) != 0 {
		return Number{}, strconv.ErrRange
	}
	scale := two
	if five > scale {
		scale = five
	}
	mul := new(big.Int).Exp(big.NewInt(2), big.NewInt(int64(scale-two)), nil)
	mul.Mul(mul, new(big.Int).Exp(big.NewInt(5), big.NewInt(int64(scale-five)), nil))
	num := new(big.Int).Mul(r.Num(), mul)
	negative := num.Sign() < 0
	num.Abs(num)
	digits := num.String()
	if scale > 0 {
		for len(digits) <= scale {
			digits = "0" + digits
		}
		i := len(digits) - scale
		digits = strings.TrimRight(digits[:i]+"."+digits[i:], "0")
		digits = strings.TrimSuffix(digits, ".")
	}
	if negative {
		digits = "-" + digits
	}
	return Number{lexeme: digits}, nil
}
func (n Number) Canonical() (string, error) {
	r, err := n.rat()
	if err != nil {
		return "", err
	}
	canonical, err := numberFromRat(r)
	if err != nil {
		return "", err
	}
	return canonical.String(), nil
}
func validNumber(s string) bool {
	if s == "" {
		return false
	}
	i := 0
	if s[i] == '-' {
		i++
		if i == len(s) {
			return false
		}
	}
	digits := func() bool {
		start, prev := i, false
		for i < len(s) {
			c := s[i]
			if c >= '0' && c <= '9' {
				i++
				prev = true
				continue
			}
			if c == '_' && prev && i+1 < len(s) && s[i+1] >= '0' && s[i+1] <= '9' {
				i++
				prev = false
				continue
			}
			break
		}
		return i > start && prev
	}
	if !digits() {
		return false
	}
	if i < len(s) && s[i] == '.' {
		i++
		if !digits() {
			return false
		}
	}
	if i < len(s) && (s[i] == 'e' || s[i] == 'E') {
		i++
		if i < len(s) && (s[i] == '+' || s[i] == '-') {
			i++
		}
		if !digits() {
			return false
		}
	}
	return i == len(s)
}
