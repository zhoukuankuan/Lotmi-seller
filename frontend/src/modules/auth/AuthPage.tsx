import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { Button } from '@/shared/ui/Button';
import { Input } from '@/shared/ui/Fields';
import { useAuth } from './AuthContext';

const REMEMBERED_USERNAME_KEY = 'lotmi:remembered_username';

function readRememberedUsername(): string {
  try {
    return window.localStorage.getItem(REMEMBERED_USERNAME_KEY) || '';
  } catch {
    return '';
  }
}

export function AuthPage() {
  const { needsSetup, refetch, resetSessionCache } = useAuth();
  const initialRemembered = needsSetup ? '' : readRememberedUsername();
  const [username, setUsername] = useState(needsSetup ? 'admin' : initialRemembered);
  const [displayName, setDisplayName] = useState(needsSetup ? '系统管理员' : '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [rememberUsername, setRememberUsername] = useState(!needsSetup ? Boolean(initialRemembered) : true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const persistUsername = (uname: string) => {
    try {
      if (rememberUsername && uname) {
        window.localStorage.setItem(REMEMBERED_USERNAME_KEY, uname);
      } else {
        window.localStorage.removeItem(REMEMBERED_USERNAME_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  };

  const handleCapsCheck = (e: KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(e.getModifierState('CapsLock'));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const cleanUsername = username.trim();
      if (needsSetup) {
        const { error } = await apiClient.POST('/api/auth/setup', {
          body: { username: cleanUsername, display_name: displayName.trim(), password },
        });
        if (error) {
          setErrorMsg(extractErrorMessage(error, '初始化失败'));
          return;
        }
      } else {
        const { error } = await apiClient.POST('/api/auth/login', {
          body: { username: cleanUsername, password },
        });
        if (error) {
          setErrorMsg(extractErrorMessage(error, '用户名或密码错误'));
          return;
        }
      }
      persistUsername(cleanUsername);
      resetSessionCache();
      await refetch();
    } finally {
      setSubmitting(false);
    }
  };

  const isLockoutError = Boolean(errorMsg && (errorMsg.includes('锁定') || errorMsg.includes('后再试')));

  return (
    <div className="lotmi-auth-canvas flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="lotmi-enter-slow w-full max-w-[400px] space-y-6">
        <div className="flex justify-center">
          <img src="/atlix-logo.svg?v=2" alt="Atlix Seller Operating System" className="h-9 w-auto select-none" />
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-8 shadow-sm sm:p-9">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">
            {needsSetup ? '创建管理员账号' : '登录工作台'}
          </h1>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">用户名</label>
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="例如 admin"
                className="h-10"
                autoComplete="username"
                autoFocus={!initialRemembered || needsSetup}
                required
              />
            </div>

            {needsSetup ? (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">显示名称</label>
                <Input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="例如 系统管理员"
                  className="h-10"
                  required
                />
              </div>
            ) : null}

            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">密码</label>
              <div className="relative">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={handleCapsCheck}
                  onKeyUp={handleCapsCheck}
                  placeholder={needsSetup ? '可留空（无密码）' : '输入密码（未设密码可留空）'}
                  autoComplete={needsSetup ? 'new-password' : 'current-password'}
                  className="h-10 pr-10"
                  autoFocus={Boolean(initialRemembered) && !needsSetup}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {capsLockOn ? (
                <div className="mt-1.5 text-xs text-amber-700">当前已开启大写锁定（Caps Lock）</div>
              ) : null}
            </div>

            {!needsSetup ? (
              <label className="flex items-center gap-2 pt-0.5 text-xs text-muted-foreground cursor-pointer select-none hover:text-foreground">
                <input
                  type="checkbox"
                  checked={rememberUsername}
                  onChange={(e) => setRememberUsername(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-border accent-primary"
                />
                记住用户名
              </label>
            ) : null}

            {errorMsg ? (
              <div
                className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                  isLockoutError
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-red-200 bg-red-50 text-red-700'
                }`}
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            ) : null}

            <Button type="submit" className="h-10 w-full" size="lg" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>验证中…</span>
                </>
              ) : needsSetup ? (
                '创建并进入'
              ) : (
                '进入工作台'
              )}
            </Button>
          </form>
        </div>

        <p className="text-center text-xs text-muted-foreground/75">Atlix Seller Operating System</p>
      </div>
    </div>
  );
}
