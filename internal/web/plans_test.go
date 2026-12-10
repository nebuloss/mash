package web

import (
	"os"
	"path/filepath"
	"testing"
)

func TestListPlans(t *testing.T) {
	t.Parallel()
	project := t.TempDir()
	dir := plansDir(project)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	write := func(name, text string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("2026-12-01-090000-older.md", "```\n# not this\n```\n# Older plan\n")
	write("2026-12-09-153045-fix-login.md", "<!-- plan -->\n\n# Fix the login timeout\n\nSteps")
	write("notes.txt", "not a plan")

	got := listPlans(project)
	if len(got) != 2 {
		t.Fatalf("want 2 plans, got %+v", got)
	}
	if got[0].Title != "Fix the login timeout" || got[1].Title != "Older plan" {
		t.Errorf("titles or order: %+v", got)
	}
	if len(listPlans(t.TempDir())) != 0 {
		t.Error("a project without plans lists some")
	}
}

func TestValidPlanName(t *testing.T) {
	t.Parallel()
	for name, want := range map[string]bool{
		"2026-12-09-153045-fix.md": true,
		"../secret.md":             false,
		"a/b.md":                   false,
		".hidden.md":               false,
		"plan.txt":                 false,
		"":                         false,
	} {
		if validPlanName(name) != want {
			t.Errorf("%q: want %v", name, want)
		}
	}
}
