local M = {}

local groups = {
    lua = { "lua_ls" },
    python = { "ty", "ruff" },
    rust = {}, -- rustaceanvim starts rust-analyzer; Mason only installs it.
    yaml = { "yamlls" },
    json = { "jsonls" },
    web = { "html", "tailwindcss" },
    jinja = { "jinja_lsp" },
    qml = { "qmlls" },
    dbt = {}, -- Optional ferrodata executable, managed outside Mason.
    markdown_images = {}, -- Inline image and Mermaid previews, no language server.
}

local function read_profile()
    local path = vim.fn.stdpath("config") .. "/lua/config/local.lua"
    if not vim.uv.fs_stat(path) then return {} end
    local profile = dofile(path)
    assert(type(profile) == "table", path .. " must return a table")
    for name, enabled in pairs(profile) do
        assert(groups[name] and type(enabled) == "boolean", "Invalid language setting: " .. tostring(name))
    end
    return profile
end

local overrides = read_profile()

function M.enabled(name)
    assert(groups[name], "Unknown language group: " .. name)
    return overrides[name] == true
end

-- Prefer the distro Qt build when present. Otherwise let Mason supply qmlls.
local system_qmlls = "/usr/lib/qt6/bin/qmlls"
M.qmlls_cmd = vim.fn.executable(system_qmlls) == 1 and { system_qmlls } or nil

function M.native_servers()
    local servers = {}
    for _, name in ipairs(vim.tbl_keys(groups)) do
        if M.enabled(name) then vim.list_extend(servers, groups[name]) end
    end
    table.sort(servers)
    return servers
end

function M.mason_servers()
    local servers = vim.tbl_filter(function(server)
        return server ~= "qmlls" or M.qmlls_cmd == nil
    end, M.native_servers())
    if M.enabled("rust") then servers[#servers + 1] = "rust_analyzer" end
    return servers
end

-- Pruning is stricter than activation: every owner must be explicitly off on disk.
function M.prunable_packages(mapping)
    local profile, eligible = read_profile(), {}
    local function consider(group, package_name)
        if package_name and eligible[package_name] ~= false then
            eligible[package_name] = profile[group] == false
        end
    end
    for group, servers in pairs(groups) do
        for _, server in ipairs(servers) do
            consider(group, mapping[server])
        end
    end
    consider("rust", mapping.rust_analyzer)
    consider("lua", "stylua")
    return eligible
end

return M
