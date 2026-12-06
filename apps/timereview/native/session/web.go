package session

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
)

// childPage appends to the configured WWW route while preserving unrelated queries.
func childPage(base, path string) string {
	u, _ := url.Parse(base) // validated by loadProfile
	fragment := u.EscapedFragment()
	if !strings.HasPrefix(fragment, "/") && !strings.HasPrefix(fragment, "!/") {
		return u.JoinPath(path).String()
	}
	route, query, hasQuery := strings.Cut(fragment, "?")
	fragment = strings.TrimRight(route, "/") + "/" + path
	if hasQuery {
		fragment += "?" + query
	}
	u.Fragment, _ = url.PathUnescape(fragment)
	u.RawFragment = fragment
	return u.String()
}

// Hash routers read the query inside the fragment. Preserve the spelling of
// escaped delimiters in unrelated route parameters through the outer URL.
func webpageURL(base string, values url.Values) (string, error) {
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return "", errors.New("invalid TimeReview webpage URL")
	}
	outer, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return "", errors.New("invalid webpage query")
	}
	query := outer
	fragment := u.EscapedFragment()
	hash := strings.HasPrefix(fragment, "/") || strings.HasPrefix(fragment, "!/")
	route, raw, _ := strings.Cut(fragment, "?")
	if hash {
		query, err = url.ParseQuery(raw)
		if err != nil {
			return "", errors.New("invalid hash route query")
		}
	}
	for k, v := range values {
		outer.Del(k)
		query.Del(k)
		if len(v) == 1 {
			query.Set(k, v[0])
		}
	}
	u.RawQuery = outer.Encode()
	if hash {
		encoded := route + "?" + query.Encode()
		u.Fragment, err = url.PathUnescape(encoded)
		if err != nil {
			return "", errors.New("invalid webpage hash route")
		}
		u.RawFragment = encoded
	}
	return u.String(), nil
}
func localizedWebpageURL(base, locale string) (string, error) {
	return webpageURL(base, url.Values{"uiLocale": {locale}, "uiLocaleSource": {"native"}})
}
func loginWebpageURL(base, device, locale string, t transaction) (string, error) {
	callback := fmt.Sprintf("http://127.0.0.1:%d/login?state=%s", t.Port, url.QueryEscape(t.State))
	return webpageURL(base, url.Values{"from": {"exe"}, "ukeyPC": {device}, "callback": {callback}, "transport": nil, "uiLocale": {locale}, "uiLocaleSource": {"native"}})
}
