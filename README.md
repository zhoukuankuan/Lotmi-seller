# Lotmi 多店铺经营与利润控制台

面向 Ozon / Lotmi 跨境卖家的模块化单体财务与经营工作台，支持多店铺自动同步、一单到底订单利润核算、半月回款与平台结算对账、COGS 成本凭证及资金账本管理。

---

## 1. 环境要求

- **操作系统**：Windows 10 / 11（推荐，已提供 PowerShell 启动与自启脚本）；Linux / macOS 可使用对应 Python / Node 命令运行。
- **Python**：3.12+
- **Node.js**：20+（含 `npm`）

---

## 2. 全新环境首次安装部署

在目标机器打开 PowerShell 并执行以下步骤：

### 2.1 克隆仓库

```powershell
git clone https://github.com/zhoukuankuan/Lotmi-seller.git
cd Lotmi-seller
```

### 2.2 初始化后端环境

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
cd ..
```

### 2.3 构建前端静态资源

> 生产/局域网单端口运行时，FastAPI 会直接托管 `frontend/dist` 静态产物，无需单独启动前端服务。

```powershell
cd frontend
npm install
npm run build
cd ..
```

### 2.4 一键启动

```powershell
# 本机访问 (http://127.0.0.1:8090)
.\scripts\start-server.ps1

# 局域网共享访问 (http://<本机IP>:8090)
.\scripts\start-server.ps1 -Lan
```

启动脚本会自动执行 `alembic upgrade head` 初始化/迁移数据库，并启动 Uvicorn 服务。首次打开浏览器会进入「创建初始管理员」引导页。

---

## 3. 局域网部署与 Windows 开机自启

### 3.1 指定端口或局域网访问

```powershell
# 自定义端口（例如 8080）并开启局域网监听
.\scripts\start-server.ps1 -Lan -Port 8080
```

> 如局域网内其他电脑无法访问，请检查 Windows 防火墙是否放行对应端口（默认 `8090`）。

### 3.2 注册为 Windows 登录后后台自启任务

```powershell
# 注册开机/登录自启（后台隐藏窗口运行，带异常自动重启）
.\scripts\install-startup-task.ps1 -Lan -Port 8090

# 如需卸载自启任务
.\scripts\install-startup-task.ps1 -Uninstall
```

---

## 4. 环境变量配置（可选）

如需覆盖默认配置，可在 `backend/.env` 中写入以下 `LOTMI_*` 变量（所有配置项定义见 `backend/app/core/config.py`）：

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `LOTMI_DATABASE_URL` | `sqlite:///.../backend/lotmi.db` | 数据库连接串；切换 PostgreSQL 时改为 `postgresql+psycopg://user:pass@host:5432/lotmi` |
| `LOTMI_AUTH_ENABLED` | `true` | 是否启用登录鉴权（单人纯本机免登录可设为 `false`） |
| `LOTMI_SECRET_KEY` | 开发默认值 | **局域网/多人使用请务必替换为随机 32 位以上密钥** |
| `LOTMI_SESSION_TTL_HOURS` | `168` | 登录 Cookie 有效期（小时，默认 7 天） |
| `LOTMI_SELLER_API_BASE_URL` | `https://api-seller.ozon.ru` | 平台 Seller API 地址 |
| `LOTMI_PERF_API_BASE_URL` | `https://api-performance.ozon.ru` | 平台 Performance API 地址 |
| `LOTMI_DEFAULT_TIMEZONE` | `Europe/Moscow` | 默认订单与财务切日时区 |
| `LOTMI_API_KEY_EXPIRY_WARN_DAYS` | `14` | API Key 临期预警天数 |

---

## 5. 日常开发与更新发布

### 5.1 前后端热更新开发模式

```powershell
# 终端 1：启动后端（带热重载）
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8090 --reload

# 终端 2：启动前端 Vite 开发服务器 (http://localhost:5173)
cd frontend
npm run dev
```

### 5.2 代码更新后重新发布（含前端构建）

```powershell
git pull
cd frontend
npm run build
cd ..
.\scripts\start-server.ps1 -Lan
```

### 5.3 提交前校验清单

```powershell
# 1. 后端静态检查与测试
cd backend
.\.venv\Scripts\python.exe -m ruff check app tests
.\.venv\Scripts\python.exe -m pytest -q

# 2. 若后端路由或 Schema 有变更，同步 OpenAPI 类型
cd ..
.\scripts\sync-api.ps1

# 3. 前端规范检查与生产构建
cd frontend
npm run lint
npm run build
```

---

## 6. 数据备份建议

- 默认 SQLite 数据库文件位于 `backend/lotmi.db`（配合 `-wal` / `-shm` 文件）。
- 建议定期在停止服务后复制备份 `backend/lotmi.db`，或将独立备份目录存放于 `backups/`（已被 `.gitignore` 忽略，不会误提交到代码仓库）。
