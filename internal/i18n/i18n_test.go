package i18n

import (
	"regexp"
	"sort"
	"testing"
)

var pluralSuffix = regexp.MustCompile(`_(zero|one|two|few|many|other)$`)

// extraPlural reports whether key is a plural form English lacks (_few, _many...)
// of a key English has in _one or _other form; languages may need those.
func extraPlural(key string, en map[string]bool) bool {
	if !pluralSuffix.MatchString(key) {
		return false
	}
	base := pluralSuffix.ReplaceAllString(key, "")
	return en[base+"_one"] || en[base+"_other"]
}

// German must have every key of en; any other language may lack keys (they fall
// back to English) and is only reported. Keys that en doesn't have are stale
// and fail for every language, except extra plural forms of a key en has.
func TestCatalogParity(t *testing.T) {
	en := map[string]bool{}
	for _, k := range Keys("en") {
		en[k] = true
	}
	for _, lang := range Languages() {
		if lang == "en" {
			continue
		}
		have := map[string]bool{}
		for _, k := range Keys(lang) {
			have[k] = true
			if !en[k] && !extraPlural(k, en) {
				t.Errorf("%s has %q, which en doesn't (stale)", lang, k)
			}
		}
		var missing, same []string
		for k := range en {
			switch {
			case !have[k]:
				missing = append(missing, k)
			case catalogs[lang][k] == catalogs["en"][k]:
				same = append(same, k)
			}
		}
		sort.Strings(missing)
		sort.Strings(same)
		if lang == "de" {
			if len(missing) > 0 {
				t.Errorf("%s is missing %d key(s): %v", lang, len(missing), missing)
			}
			continue
		}
		if len(missing) > 0 {
			t.Logf("warning: %s is missing %d key(s), English is shown: %v", lang, len(missing), missing)
		}
		if len(same) > 0 {
			t.Logf("warning: %s has %d value(s) equal to English, maybe untranslated: %v", lang, len(same), same)
		}
	}
	if !Supported("de") {
		t.Error("de has no catalog")
	}
}

func TestFromAcceptLanguage(t *testing.T) {
	for header, want := range map[string]string{
		"de-DE,de;q=0.9,en;q=0.8": "de", "de-AT": "de", "fr, de;q=0.5": "de", "fr": "en", "": "en",
	} {
		if got := FromAcceptLanguage(header); got != want {
			t.Errorf("FromAcceptLanguage(%q) = %q, want %q", header, got, want)
		}
	}
}

func TestFormatting(t *testing.T) {
	de := Locale{Lang: "de", DateFormat: "DD.MM.YYYY", NumberFormat: "comma"}
	if got := de.Km(215000); got != "215.000 km" {
		t.Fatalf("km %q", got)
	}
	if got := de.Date("2026-10-15"); got != "15.10.2026" {
		t.Fatalf("date %q", got)
	}
	if got := Default.Km(215000); got != "215,000 km" {
		t.Fatalf("km %q", got)
	}
	if got := Default.Distance(215000, "mi"); got != "133,595 mi" {
		t.Fatalf("mi %q", got)
	}
	if got := de.Distance(215000, "km"); got != "215.000 km" {
		t.Fatalf("distance km %q", got)
	}
	for tenths, want := range map[int64]string{12504: "1,250.4 h", 12620: "1,262 h", 3: "0.3 h", 0: "0 h"} {
		if got := Default.Hours(tenths); got != want {
			t.Errorf("hours %d: %q, want %q", tenths, got, want)
		}
	}
	if got := de.Hours(12504); got != "1.250,4 h" {
		t.Fatalf("de hours %q", got)
	}
	us := Locale{Lang: "en", DateFormat: "MM/DD/YYYY", NumberFormat: "point"}
	if got := us.Date("2026-10-15"); got != "10/15/2026" {
		t.Fatalf("us date %q", got)
	}
	if got := de.T("notify.overdue.title", map[string]string{"reminder": "Öl", "vehicle": "S203"}); got != "Überfällig: Öl — S203" {
		t.Fatalf("t %q", got)
	}
	if got := (Locale{Lang: "fr"}).T("notify.test.title", nil); got != "torq test notification" {
		t.Fatalf("fallback %q", got)
	}
}

func TestDuration(t *testing.T) {
	en := Default
	de := Locale{Lang: "de", DateFormat: "DD.MM.YYYY", NumberFormat: "comma"}
	cases := []struct {
		minutes int64
		enWant  string
		deWant  string
	}{
		{-10, "0 min", "0 min"},
		{0, "0 min", "0 min"},
		{45, "45 min", "45 min"},
		{60, "1 h", "1 h"},
		{120, "2 h", "2 h"},
		{150, "2 h 30 min", "2 h 30 min"},
		{60000, "1,000 h", "1.000 h"},
		{60015, "1,000 h 15 min", "1.000 h 15 min"},
	}
	for _, tc := range cases {
		if got := en.Duration(tc.minutes); got != tc.enWant {
			t.Errorf("en.Duration(%d) = %q, want %q", tc.minutes, got, tc.enWant)
		}
		if got := de.Duration(tc.minutes); got != tc.deWant {
			t.Errorf("de.Duration(%d) = %q, want %q", tc.minutes, got, tc.deWant)
		}
	}
}

func TestExtraPlural(t *testing.T) {
	en := map[string]bool{
		"pdf.plan.months_one":   true,
		"pdf.plan.months_other": true,
		"only.other_other":      true,
		"plain.key":             true,
	}
	for key, want := range map[string]bool{
		"pdf.plan.months_few":   true, // extra form of an English plural pair
		"pdf.plan.months_many":  true,
		"only.other_few":        true, // English has just _other
		"pdf.plan.months_one":   true,
		"unknown.key_few":       false, // English has no such base key
		"plain.key_few":         false, // base exists but isn't plural
		"pdf.plan.months_extra": false, // not a plural suffix
		"pdf.plan.weeks":        false,
	} {
		if got := extraPlural(key, en); got != want {
			t.Errorf("extraPlural(%q) = %v, want %v", key, got, want)
		}
	}
}
