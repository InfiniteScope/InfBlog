package content

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Only notation. No macros, expansions, file access or terminal controls.
// Leave unsupported or malformed expressions intact instead of dropping terms.
func linearMath(src string) (string, bool) {
	t := texReader{s: src}
	value := t.read(0, 0)
	return value, value != "" && !t.failed && len(t.env) == 0
}

type texReader struct {
	s      string
	failed bool
	env    []string
}

func (t *texReader) read(end rune, depth int) string {
	var b strings.Builder
	var previous rune
	for t.s != "" && !t.failed {
		if end != 0 && rune(t.s[0]) == end {
			t.s = t.s[1:]
			end = 0
			break
		}
		token := t.s
		if token[0] == '\\' && unicode.IsDigit(previous) && isFractionCommand(mathCommand(token)) {
			// A mixed number (2\frac12) and a product are different.
			// Keep the original rather than guessing or outputting 21/2.
			t.failed = true
			break
		}
		value := t.atom(depth)
		if token[0] == '{' && hasMathScript(t.s) && !simpleMathBase.MatchString(value) {
			// {x^2}^3 must never be flattened to x²³.
			value = "(" + value + ")"
		}
		if (value == "+" || value == "−") && previous != 0 && !strings.ContainsRune("([{⟦=<>≈×÷+−,;", previous) {
			value = " " + value + " "
		}
		if visible := strings.TrimSpace(value); visible != "" {
			previous, _ = utf8.DecodeLastRuneInString(visible)
		}
		b.WriteString(value)
	}
	if end != 0 {
		t.failed = true
	}
	return strings.ReplaceAll(strings.Join(strings.Fields(b.String()), " "), " ,", ",")
}

func (t *texReader) atom(depth int) string {
	if depth > 24 || len(t.s) == 0 {
		t.failed = true
		return ""
	}
	r, n := utf8.DecodeRuneInString(t.s)
	t.s = t.s[n:]
	arg := func() string {
		t.s = strings.TrimLeftFunc(t.s, unicode.IsSpace)
		return t.atom(depth + 1)
	}
	switch r {
	case '{':
		return t.read('}', depth+1)
	case '}':
		t.failed = true
	case '^', '_':
		return mathScript(r, arg())
	case '=':
		return " = "
	case '<', '>':
		return " " + string(r) + " "
	case '-':
		return "−"
	case ',':
		return ", "
	case '&':
		if len(t.env) > 0 && strings.HasSuffix(t.env[len(t.env)-1], "matrix") {
			return ", "
		}
		return " "
	case '\\':
		if len(t.s) == 0 {
			t.failed = true
			return ""
		}
		end := 0
		for end < len(t.s) && asciiMathLetter(t.s[end]) {
			end++
		}
		if end == 0 {
			_, end = utf8.DecodeRuneInString(t.s)
		}
		op := t.s[:end]
		t.s = t.s[end:]
		switch op {
		case "frac", "dfrac", "tfrac":
			num, den := arg(), arg()
			if num == "" || den == "" {
				t.failed = true
			}
			fraction := mathGroup(num) + "/" + mathFactor(den)
			rest := strings.TrimLeftFunc(t.s, unicode.IsSpace)
			if len(rest) == 0 {
				return fraction
			}
			next, _ := utf8.DecodeRuneInString(rest)
			command := mathCommand(rest)
			// Adjacent digits must not fuse into a new denominator. A
			// following named symbol, e.g. alpha, is a separate factor.
			if unicode.IsDigit(next) || isFractionCommand(command) {
				return fraction + " × "
			}
			sym, _ := utf8.DecodeRuneInString(mathSymbols[command])
			if hasMathScript(rest) || len(rest) == len(t.s) && (unicode.IsLetter(next) || unicode.IsLetter(sym) || strings.ContainsRune("({|", next) || command == "sqrt") {
				return "(" + fraction + ")"
			}
			return fraction
		case "binom":
			return "C(" + arg() + ", " + arg() + ")"
		case "sqrt":
			root := "√"
			if strings.HasPrefix(t.s, "[") {
				t.s = t.s[1:]
				idx := t.read(']', depth+1)
				switch idx {
				case "2":
				case "3":
					root = "∛"
				case "4":
					root = "∜"
				default:
					root = mathScript('^', idx) + root
				}
			}
			a := arg()
			if a == "" {
				t.failed = true
			}
			if !simpleMathBase.MatchString(a) {
				a = "(" + a + ")"
			}
			next, _ := utf8.DecodeRuneInString(t.s)
			if hasMathScript(t.s) || unicode.IsLetter(next) || unicode.IsDigit(next) {
				return "(" + root + a + ")"
			}
			return root + a
		case "pmod":
			return " (mod " + arg() + ")"
		case "begin", "end":
			name := arg()
			var l, h string
			switch name {
			case "aligned", "align", "gathered", "split":
			case "matrix", "bmatrix":
				l, h = "⟦", "⟧"
			case "pmatrix":
				l, h = "(", ")"
			default:
				t.failed = true
			}
			if op == "begin" {
				t.env = append(t.env, name)
				return l
			}
			if len(t.env) == 0 || t.env[len(t.env)-1] != name {
				t.failed = true
				return ""
			}
			t.env = t.env[:len(t.env)-1]
			return h
		case "left", "right", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "rm", "displaystyle", "limits", "!":
			return ""
		case "mathrm", "mathit", "mathbf", "text", "textbf", "textrm", "mathsf", "operatorname", "underbrace", "overbrace":
			return arg()
		case "mathbb":
			a := arg()
			if bb, ok := blackboard[a]; ok {
				return bb
			}
			return a
		case "max", "min", "log", "ln", "exp", "sin", "cos", "tan", "lim", "deg", "gcd", "det", "arg":
			return " " + op
		case " ", ",", ";", ":", "quad", "qquad", "enspace", "thinspace":
			return " "
		case "%", "$", "_", "&", "{", "}", "#", "|":
			return op
		case "\\":
			return " ; "
		default:
			if value, ok := mathSymbols[op]; ok {
				return value
			}
			t.failed = true
		}
	}
	return string(r)
}

func asciiMathLetter(c byte) bool { return c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' }

func mathCommand(s string) string {
	if len(s) == 0 || s[0] != '\\' {
		return ""
	}
	end := 1
	for end < len(s) && asciiMathLetter(s[end]) {
		end++
	}
	return s[1:end]
}

func isFractionCommand(op string) bool {
	return op == "frac" || op == "dfrac" || op == "tfrac"
}

func hasMathScript(s string) bool {
	s = strings.TrimLeftFunc(s, unicode.IsSpace)
	return len(s) != 0 && (s[0] == '^' || s[0] == '_')
}

// Without a horizontal fraction bar or a radical overline, the boundary
// of a product such as xy is ambiguous. Group anything beyond a single
// number or symbol. A denominator may carry a script (e.g. 10⁸, Sᵢ, T_D).
const mathBasePattern = `(?:[0-9]+(?:\.[0-9]+)?|[\pL∞])`

var simpleMathBase = regexp.MustCompile("^" + mathBasePattern + "$")
var simpleMathFactor = regexp.MustCompile("^" + mathBasePattern + `(?:_[A-Za-z]+|[\p{Lm}\p{No}]+)?$`)

func mathFactor(s string) string {
	if simpleMathFactor.MatchString(s) {
		return s
	}
	return "(" + s + ")"
}

func mathGroup(s string) string {
	if strings.ContainsAny(s, " +−×÷·/∘⊕=,") {
		return "(" + s + ")"
	}
	return s
}

// A partial Unicode script can change the meaning. Retain the whole linear
// subscript (e.g. T_D) if even one symbol has no equivalent.
func mathScript(mark rune, s string) string {
	const base = "0123456789+-=()"
	letters, script := base+"aehijklmnoprstx", []rune("₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜₓ")
	if mark == '^' {
		letters, script = base+"abcdefghijklmnoprstuvwxyz", []rune("⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ")
	}
	var b strings.Builder
	for _, v := range s {
		if v == ' ' {
			continue
		}
		if v == '−' {
			v = '-'
		}
		i := strings.IndexRune(letters, v)
		if i < 0 || i >= len(script) {
			if mark == '^' && utf8.RuneCountInString(s) > 1 {
				return "^(" + s + ")"
			}
			return string(mark) + mathGroup(s)
		}
		b.WriteRune(script[i])
	}
	return b.String()
}

var blackboard = map[string]string{"R": "ℝ", "Q": "ℚ", "N": "ℕ", "Z": "ℤ", "C": "ℂ", "F": "𝔽"}
var mathSymbols = map[string]string{
	"alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ϵ", "varepsilon": "ε", "zeta": "ζ", "eta": "η", "theta": "θ", "vartheta": "ϑ",
	"iota": "ι", "kappa": "κ", "lambda": "λ", "mu": "μ", "nu": "ν", "xi": "ξ", "pi": "π", "rho": "ρ", "sigma": "σ", "tau": "τ", "upsilon": "υ", "phi": "ϕ", "varphi": "φ", "chi": "χ", "psi": "ψ", "omega": "ω",
	"Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ", "Pi": "Π", "Sigma": "Σ", "Upsilon": "Υ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω",
	"times": " × ", "cdot": " · ", "div": " ÷ ", "pm": "±", "mp": "∓", "oplus": " ⊕ ", "otimes": " ⊗ ", "bmod": " mod ", "mod": " mod ",
	"sum": "∑", "prod": "∏", "int": "∫", "infty": "∞", "partial": "∂", "nabla": "∇", "dots": "…", "ldots": "…", "cdots": "⋯", "vdots": "⋮", "ddots": "⋱",
	"to": " → ", "rightarrow": " → ", "leftarrow": " ← ", "leftrightarrow": " ↔ ", "Rightarrow": " ⇒ ", "Leftarrow": " ⇐ ", "Leftrightarrow": " ⇔ ", "implies": " ⇒ ", "iff": " ⇔ ", "mapsto": " ↦ ", "rightsquigarrow": " ⇝ ",
	"le": " ≤ ", "leq": " ≤ ", "ge": " ≥ ", "geq": " ≥ ", "lt": " < ", "gt": " > ", "ne": " ≠ ", "neq": " ≠ ", "equiv": " ≡ ", "approx": " ≈ ", "sim": " ∼ ", "simeq": " ≃ ", "propto": " ∝ ",
	"in": " ∈ ", "notin": " ∉ ", "subset": " ⊂ ", "subseteq": " ⊆ ", "cup": " ∪ ", "cap": " ∩ ", "emptyset": "∅", "forall": "∀", "exists": "∃", "land": " ∧ ", "lor": " ∨ ", "neg": "¬",
	"lfloor": "⌊", "rfloor": "⌋", "lceil": "⌈", "rceil": "⌉", "langle": "⟨", "rangle": "⟩", "vert": "|", "Vert": "‖", "lvert": "|", "rvert": "|",
}
