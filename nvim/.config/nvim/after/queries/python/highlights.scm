; extends

; Treat percent-format cell markers as headings.
((comment) @markup.heading
  (#lua-match? @markup.heading "^#%s*%%%%")
  (#set! priority 105))
