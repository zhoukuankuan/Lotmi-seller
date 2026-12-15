# Lotmi 多店铺经营与利润控制台

面向跨境卖家的新一代 **Lotmi**（原 Ozon Global）多店铺经营与利润管理系统。

## 快速启动（Windows 本机 / 局域网）

在项目根目录打开 PowerShell：

```powershell
# 本机访问 (http://127.0.0.1:8090)
.\scripts\start-server.ps1

# 局域网共享访问 (http://<本机IP>:8090)
.\scripts\start-server.ps1 -Lan
```

首次打开浏览器将自动进入「创建初始管理员」引导页；如单人本机希望免登录，可在 `backend/.env` 设置 `LOTMI_AUTH_ENABLED=false`。

## 开发与校验命令

```powershell
# 后端代码检查与测试
cd backend
.\.venv\Scripts\python.exe -m ruff check app tests
.\.venv\Scripts\python.exe -m pytest -q

# 前端类型生成（后端路由变动后）、代码检查与构建
cd ..\frontend
npm run gen:api
npm run lint
npm run build
```
