; extends

; Only dbt uses SQL for the raw text between Jinja tags.
((content) @injection.content
  (#dbt-sql?)
  (#set! injection.language "sql"))
