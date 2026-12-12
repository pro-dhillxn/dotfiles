local M = {}

local badges = {
    ignored = { "!", "MiniDiffSignChange", 1 },
    untracked = { "?", "MiniDiffSignDelete", 2 },
    added = { "+", "MiniDiffSignAdd", 3 },
    modified = { "•", "MiniDiffSignChange", 4 },
    staged = { "✹", "MiniDiffSignChange", 4 },
    mixed = { "≠", "MiniDiffSignChange", 4 },
    renamed = { "→", "MiniDiffSignChange", 5 },
    deleted = { "-", "MiniDiffSignDelete", 6 },
    conflict = { "⇄", "MiniDiffSignDelete", 7 },
}

local function badge_for(xy)
    if xy == "??" then return badges.untracked end
    if xy == "!!" then return badges.ignored end
    if xy:find("U", 1, true) or xy == "AA" or xy == "DD" then return badges.conflict end
    if xy:find("D", 1, true) then return badges.deleted end
    if xy:find("[RC]") then return badges.renamed end
    if xy == "A " then return badges.added end
    if xy:sub(1, 1) == " " then return badges.modified end
    if xy:sub(2) == " " then return badges.staged end
    return badges.mixed
end

local function parent(path)
    return path:match("^(.+)/[^/]+$")
end

local function parse_status(stdout)
    local status = { paths = {}, directories = {}, collapsed = {} }
    local records = stdout:gmatch("([^%z]+)%z")
    for record in records do
        local xy, path = record:sub(1, 2), record:sub(4)
        -- With -z, renames/copies list the destination first, then the source.
        if xy:find("[RC]") then records() end
        local badge = badge_for(xy)
        if path:sub(-1) == "/" then
            path = path:sub(1, -2)
            status.collapsed[path] = badge
        end
        status.paths[path] = badge

        local dir = parent(path)
        while dir do
            local existing = status.directories[dir]
            if existing and existing[3] >= badge[3] then break end
            status.directories[dir] = badge
            dir = parent(dir)
        end
    end
    return status
end

local function inherited_badge(status, dir)
    while dir do
        if status.collapsed[dir] then return status.collapsed[dir] end
        dir = parent(dir)
    end
end

function M.setup(files)
    if vim.fn.executable("git") ~= 1 then return end

    local api = vim.api
    local ns = api.nvim_create_namespace("mini_files_git")
    local group = api.nvim_create_augroup("MiniFilesGit", { clear = true })
    local repos, views = {}, {}
    local ttl_ms = 2000

    local function redraw(buf, view)
        if not api.nvim_buf_is_loaded(buf) then return end
        api.nvim_buf_clear_namespace(buf, ns, 0, -1)
        local status = view.repo.status
        if not status then return end

        local inherited = inherited_badge(status, view.relative_dir)
        local prefix = view.relative_dir == "." and "" or view.relative_dir .. "/"
        for row = 1, api.nvim_buf_line_count(buf) do
            local entry = files.get_fs_entry(buf, row)
            if entry then
                local path = prefix .. entry.name
                local badge = status.paths[path] or status.directories[path] or inherited
                if badge then
                    local sign, hl = badge[1], badge[2]
                    local stat = vim.uv.fs_lstat(entry.path)
                    if stat and stat.type == "link" and vim.fn.strdisplaywidth("↩" .. sign) <= 2 then
                        sign = "↩" .. sign
                    end
                    api.nvim_buf_set_extmark(buf, ns, row - 1, 0, { sign_text = sign, sign_hl_group = hl })

                    local line = api.nvim_buf_get_lines(buf, row - 1, row, false)[1]
                    if vim.endswith(line, entry.name) then
                        api.nvim_buf_set_extmark(buf, ns, row - 1, #line - #entry.name, {
                            end_col = #line,
                            hl_group = hl,
                        })
                    end
                end
            end
        end
    end

    local function now()
        return vim.uv.hrtime() / 1e6
    end

    local function refresh(repo)
        if repo.pending or now() < repo.expires_at then return end
        repo.pending, repo.invalidated = true, false

        local on_exit = vim.schedule_wrap(function(result)
            if repos[repo.root] ~= repo then return end -- Explorer closed while Git was running.
            repo.pending = false
            if repo.invalidated then return refresh(repo) end

            repo.expires_at = now() + ttl_ms
            repo.status = result.code == 0 and parse_status(result.stdout or "") or nil
            for buf, view in pairs(repo.views) do
                redraw(buf, view)
            end
        end)

        local ok = pcall(vim.system, {
            "git", "--no-optional-locks", "status", "--porcelain=v1", "-z",
            "--untracked-files=normal", "--ignored=matching",
        }, { cwd = repo.root, timeout = 10000 }, on_exit)
        if not ok then on_exit({ code = 1 }) end
    end

    local function forget(buf)
        local view = views[buf]
        if not view then return end
        local repo = view.repo
        views[buf], repo.views[buf] = nil, nil
        if not next(repo.views) then repos[repo.root] = nil end
    end

    api.nvim_create_autocmd("User", {
        group = group,
        pattern = "MiniFilesBufferUpdate",
        callback = function(event)
            local buf = event.data.buf_id
            -- BufferUpdate can run before a window exists. MiniFiles encodes the
            -- represented path in the buffer name, even when the directory is empty.
            local dir = api.nvim_buf_get_name(buf):match("^minifiles://%d+/(.+)$")
            local root = dir and vim.fn.isdirectory(dir) == 1 and vim.fs.root(dir, ".git")
            local relative_dir = root and vim.fs.relpath(root, dir)
            local view = views[buf]
            if view and (not relative_dir or view.repo.root ~= root) then
                forget(buf)
                api.nvim_buf_clear_namespace(buf, ns, 0, -1)
                view = nil
            end
            if not relative_dir then return end

            local repo = repos[root] or { root = root, expires_at = 0, views = {} }
            repos[root] = repo
            view = { repo = repo, relative_dir = relative_dir }
            views[buf], repo.views[buf] = view, view
            redraw(buf, view)
            refresh(repo)
        end,
    })

    api.nvim_create_autocmd("User", {
        group = group,
        pattern = "MiniFilesWindowUpdate",
        callback = function(event)
            -- Fires on cursor movement: only check the cache, never redraw here.
            local view = views[event.data.buf_id]
            if view then refresh(view.repo) end
        end,
    })

    api.nvim_create_autocmd("User", {
        group = group,
        pattern = "MiniFilesAction*",
        callback = function(event)
            local from, to = event.data.from, event.data.to
            for root, repo in pairs(repos) do
                if (from and vim.fs.relpath(root, from)) or (to and vim.fs.relpath(root, to)) then
                    -- Synchronize redraws the buffers after the actions finish.
                    repo.expires_at = 0
                    repo.invalidated = repo.pending
                end
            end
        end,
    })

    api.nvim_create_autocmd("BufWipeout", {
        group = group,
        pattern = "minifiles://*",
        callback = function(event) forget(event.buf) end,
    })
end

return M
