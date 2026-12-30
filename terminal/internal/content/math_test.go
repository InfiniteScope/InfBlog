package content

import (
	"strings"
	"testing"
)

func TestPrepareMathArticle(t *testing.T) {
	tests := []struct{ src, want string }{
		{"$e^{i\\pi}+1=0$", "e^(iπ) + 1 = 0"},
		{"$\\frac{x}{2y}$", "x/(2y)"},
		{"$x_t + 2^z + x_x$", "xₜ + 2ᶻ + xₓ"},
		{"行内 `$code$` 和 $x^2$，金额 $12.50 与 $9。", "行内 `$code$` 和 x²，金额 $12.50 与 $9。"},
		{"分组 $M_1,M_2,\\dots,M_n$。", "分组 M₁, M₂, …, Mₙ。"},
		{"带宽 $100\\ \\mathrm{Mb/s}$，时延 $20\\ \\mathrm{ms}$。", "带宽 100 Mb/s，时延 20 ms。"},
		{"$$T_D=\\frac{1500\\times 8}{10^8}\\ \\mathrm{s}=0.12\\ \\mathrm{ms}$$", "T_D = (1500 × 8)/10⁸ s = 0.12 ms"},
		{"$$U=\\frac{T_D}{T_D+\\mathrm{RTT}+T_A}\\approx\\frac{0.12}{40.12}\\approx 0.3\\%$$", "U = T_D/(T_D + RTT + T_A) ≈ 0.12/40.12 ≈ 0.3%"},
		{"$D_i=\\frac34D_{i-1}+\\frac14 x$", "Dᵢ = (3/4)Dᵢ₋₁ + 1/4 x"},
		{"$\\mathrm{RTO}_{\\rm raw}=S_i+\\max(G,4D_i)$", "RTO_raw = Sᵢ + max(G, 4Dᵢ)"},
		{"$\\sqrt[3]{x}\\quad \\sqrt{x^2+y^2}$", "∛x √(x² + y²)"},
		{"$\\binom{n}{m}=\\frac{n!}{m!(n-m)!}$", "C(n, m) = n!/(m!(n − m)!)"},
		{"$$\n\\sum_{i=1}^{n}i = \\frac{n(n + 1)}{2}\n$$", "∑ᵢ₌₁ⁿi = (n(n + 1))/2"},
		{"$$\r\n\\begin{aligned}\r\na&=\\alpha \\\\ \r\nb&=\\Delta\\end{aligned}\r\n$$", "a = α ; b = Δ"},
		{"$$H_2=\\begin{bmatrix}+1 & +1 \\\\ +1 & -1\\end{bmatrix}$$", "H₂ = ⟦+1, +1 ; +1, −1⟧"},
		{"前 $x^2$ 后\n\n> 行 $x_i$\n\n- **$\\pi$**", "前 x² 后\n\n> 行 xᵢ\n\n- **π**"},
		{"$2^{16}\\equiv 1\\pmod{2^{16}-1}$", "2¹⁶ ≡ 1 (mod 2¹⁶ − 1)"},
	}
	for _, tc := range tests {
		if got := PrepareMath(tc.src); got != tc.want {
			t.Errorf("source %q\n got %q\nwant %q", tc.src, got, tc.want)
		}
	}
}

func TestMathScopeAndCurrency(t *testing.T) {
	for _, tc := range []struct{ src, want string }{
		{`$\frac12\frac34$`, "1/2 × 3/4"},
		{`$\frac{1}{2}3$`, "1/2 × 3"},
		{`$\frac{1}{xy}$`, "1/(xy)"},
		{`$\frac12\alpha$`, "(1/2)α"},
		{`$\sqrt{ab}+\sqrt{a}b$`, "√(ab) + (√a)b"},
		{`${a+b}^2$`, "(a + b)²"},
		{`${xy}_{i}$`, "(xy)ᵢ"},
		{`$\sqrt{2}^2+\sqrt{2^2}$`, "(√2)² + √(2²)"},
		{`${x^2}^3$`, "(x²)³"},
		{`$2\frac12$`, `$2\frac12$`},
		{`价格 $19.99 到 $29.99，$x_2$。`, "价格 $19.99 到 $29.99，x₂。"},
		{`$12,345.67元，公式$x^2$。`, "$12,345.67元，公式x²。"},
		{`向量 $1,2,3$ 和 $1,x_i,y_j$`, "向量 1, 2, 3 和 1, xᵢ, yⱼ"},
		{`序列 $1，2，3$ 或 $1，x_i，y_j$`, "序列 1，2，3 或 1，xᵢ，yⱼ"},
	} {
		if got := Render(tc.src, 96, false); got != tc.want {
			t.Errorf("%q: got %q want %q", tc.src, got, tc.want)
		}
	}
}

func TestPrepareMathBoundaries(t *testing.T) {
	for _, src := range []string{
		"金额 $10.75 和 $20.90。", "$5-$10", "code: `$x^2$`", "``a`$x^2$``",
		"```sh\nprintf '$x$'\n```", "~~~js\nconst result='$M_2$'\n~~~",
		"    $M_1$\n", "\\$x_1\\$", "不能闭合 $x_1", "$$x_2$", "$$ $",
		"[价格](https://site.example/$x^2$)", "![价格](/uploads/$a_b$.png)",
		"<https://site.example/$x^2$>", "https://site.example/?a=$x_2$",
		"$\\newcommand{a}{b}$", "$\\frac{a}$", "$x_{1$", "$$\\begin{matrix}a$$",
		"$" + strings.Repeat("{", 1000) + "x" + strings.Repeat("}", 1000) + "$",
		"$" + strings.Repeat("a", 8193) + "$",
	} {
		if got := PrepareMath(src); got != src {
			t.Errorf("input was changed %q -> %q", src, got)
		}
	}
}

func TestPrepareMathMarkdown(t *testing.T) {
	md := "| 公式 | 结果 |\n|---|---|\n| $|x|$ | $a * b$ |\n\n> $$\n> T_D=1\n> $$\n\n$a < b > c$"
	plain := Render(md, 80, false)
	for _, value := range []string{"|x|", "a * b", "T_D = 1", "a < b > c"} {
		if !strings.Contains(plain, value) {
			t.Errorf("%q missing in %q", value, plain)
		}
	}
}

func FuzzPrepareMath(f *testing.F) {
	for _, seed := range []string{"x_1 = \\frac34", "\\begin{bmatrix}1 & 2\\\\3 & 4\\end{bmatrix}", "^z_t+\\sqrt[3]{i}", "$$$", "a\n\n# x"} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, src string) { PrepareMath("$$" + src + "$$") })
}
