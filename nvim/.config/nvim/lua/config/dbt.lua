local M = {}
local markers = { "dbt_project.yml", "dbt_project.yaml" }

local function dbt_root(path)
    local dir = vim.fs.dirname(path)
    while dir do
        for _, marker in ipairs(markers) do
            local stat = vim.uv.fs_stat(vim.fs.joinpath(dir, marker))
            if stat and stat.type == "file" then return dir end
        end
        -- Check the repo root itself, but never inherit a project outside it.
        -- Worktrees and submodules have a .git file instead of a directory.
        if vim.uv.fs_stat(vim.fs.joinpath(dir, ".git")) then return nil end
        local parent = vim.fs.dirname(dir)
        if parent == dir then return nil end
        dir = parent
    end
end

function M.detect_sql(path)
    local root = dbt_root(path)
    return root and "sql.dbt" or "sql", function(buf)
        vim.b[buf].dbt_root = root
    end
end

return M
