# Lotmi (Atlix) 多店铺经营与利润控制台

面向 Ozon / Lotmi 跨境卖家的模块化单体财务与经营工作台，支持多店铺自动同步、一单到底订单利润核算、半月回款与平台结算对账、COGS 成本凭证、资金账本及多角色店铺权限隔离。

---

## 1. 环境要求

- **操作系统**：Windows 10 / 11（推荐，已提供 PowerShell 启动、开机自启与防火墙放行脚本）；Linux / macOS 可使用对应 Python / Node 命令运行。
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

### 2.4 一键启动服务

```powershell
# 仅本机访问 (http://127.0.0.1:8090)
.\scripts\start-server.ps1

# 局域网共享访问 (http://<本机IP>:8090)
.\scripts\start-server.ps1 -Lan
```

启动脚本会自动执行 `alembic upgrade head` 初始化或迁移数据库，并启动 Uvicorn 服务。

---

## 3. 控制台使用步骤（业务闭环指南）

首次部署并启动服务后，按以下顺序完成初始化与日常经营核算：

### 第一步：初始化管理员与账号权限
1. 打开浏览器访问 `http://127.0.0.1:8090`（或局域网 IP），首次运行会进入**「创建初始管理员」**引导页，设置管理员账号（支持空密码或自定义密码）。
2. 如需团队协作，点击左下角头像 → **「账号与权限」**创建成员账号：
   - **系统管理员 (`admin`)**：全功能管理，含店铺、费率规则、账号权限、登录日志审计及月度关账/反结账。
   - **财务 (`finance`)**：负责回款核对、平台结算、资金账本、汇率与成本维护。
   - **运营 (`operator`)**：查看经营总览、订单利润、SKU 盈利分析及日常数据同步。
   - **只读 (`viewer`)**：仅查看授权范围内的经营与财务数据。
   - **店铺数据隔离**：可为每个账号指定「全部店铺」或「仅授权店铺」，并设置默认进入店铺；系统自带登录失败锁定保护与登录日志审计。

### 第二步：接入店铺与基础资料
1. **添加店铺**：点击左下角头像 → **「店铺与同步」**，填写店铺名称、Client-ID、Seller API Key 与默认时区（默认 `Europe/Moscow`），保存前会自动校验 API 权限与有效期。
2. **维护 SKU 成本与汇率**：
   - 进入 **「基础资料 → SKU 成本」**，录入或批量导入/导出各 SKU 的采购成本（CNY）及生效日期（缺成本订单会保留待补录提示，绝不伪造为 0）。
   - 进入 **「基础资料 → 汇率管理」**，维护参考汇率；实际结算月份优先采用当月已确认回款的加权实付汇率。
   - 如需估算未出账订单平台费，可在 **「基础资料 → 费率规则」** 按履约方式配置佣金与物流规则。

### 第三步：同步平台数据与订单利润核算
1. 在 **「店铺与同步」** 选择日期范围触发同步（后台异步按天短事务执行，可实时查看进度）。
2. 进入 **「订单与财务 → 订单经营利润」**：
   - 查看每笔订单的**收入、平台扣费、采购成本、直算净利**与核算覆盖率；
   - 点击任意订单可打开右侧**电子账单小票抽屉**，逐项核对实际流水与估算项，缺失成本可就地跳转补录并重算。
3. 进入 **「经营分析 → 经营总览 / SKU 盈利」**：
   - 总览展示本月已核算净利、在途预估、退货扣费、汇兑差额、异常待办以及**盈利 Top SKU / 亏损与高退货预警 SKU**。

### 第四步：平台结算对账、回款确认与资金账本
1. 进入 **「订单与财务 → 平台结算」**，同步当月现金流账单与平台划款记录，导入或填写每笔划款的**实际到账 CNY**。
2. 核对三层损益（销售应计 → 平台扣费占比与逐笔流水下钻 → COGS 成本凭证 → 结算净利）及正式月报 Diff，无误后可导出月度结算 Excel 或执行**月度关账**锁定历史快照。
3. 在 **「订单与财务 → 资金账本」** 登记站外运营支出与货款/备用金调拨（综合净利仅扣减站外运营费用，不与单笔订单 COGS 重复扣减）。

---

## 4. 局域网部署与 Windows 开机自启

### 4.1 指定端口或局域网访问

```powershell
# 自定义端口（例如 8080）并开启局域网监听
.\scripts\start-server.ps1 -Lan -Port 8080
```

> 如局域网内其他电脑无法访问，请检查 Windows 防火墙是否放行对应端口（默认 `8090`）；使用下方的 `-OnBoot` 或管理员身份注册自启任务时会自动添加防火墙放行规则。

### 4.2 注册 Windows 自动启动任务

```powershell
# 方式 A：当前用户登录后自动启动（无需管理员权限）
.\scripts\install-startup-task.ps1 -Lan -Port 8090

# 方式 B：系统开机即后台启动（无需登录桌面，自动放行防火墙，需以管理员身份运行 PowerShell）
.\scripts\install-startup-task.ps1 -Lan -Port 8090 -OnBoot

# 卸载自启任务（并清理对应防火墙规则）
.\scripts\install-startup-task.ps1 -Uninstall -Port 8090
```

---

## 5. 环境变量配置（可选）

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

## 6. 日常开发与更新发布

### 6.1 前后端热更新开发模式

```powershell
# 终端 1：启动后端（带热重载）
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8090 --reload

# 终端 2：启动前端 Vite 开发服务器 (http://localhost:5173)
cd frontend
npm run dev
```

### 6.2 拉取最新代码后重新部署

```powershell
git pull
cd frontend
npm run build
cd ..
.\scripts\start-server.ps1 -Lan
```

> 注：`start-server.ps1` 会自动执行 `alembic upgrade head`，无需手动运行数据库迁移。

### 6.3 提交前校验清单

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

## 7. 数据备份建议

- 默认 SQLite 数据库文件位于 `backend/lotmi.db`（配合 `-wal` / `-shm` 文件）。
- 建议定期在停止服务后复制备份 `backend/lotmi.db`，或将独立备份目录存放于 `backups/`（已被 `.gitignore` 忽略，不会误提交到代码仓库）。
