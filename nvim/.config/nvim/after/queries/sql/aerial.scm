; extends

((cte
  (identifier) @name) @symbol
  (#set! kind "Class"))

; The SQL grammar can put INTO on the SELECT statement or split it into
; program-level siblings (for example, with SELECT INTO but no FROM clause).
([
  (statement
    (select)
    . (keyword_into) @start
    . (select_expression . (term value: (_) @name @symbol @end)))
  (program
    (statement (select))
    . (_) @start
    . (_) @name @symbol @end)
]
  (#lua-match? @start "^[Ii][Nn][Tt][Oo]$")
  (#lua-match? @name "^%s*%[?##?[%w_@$#]+%]?%s*$")
  (#trim! @name 1 1 1 1)
  (#set! kind "Class"))
