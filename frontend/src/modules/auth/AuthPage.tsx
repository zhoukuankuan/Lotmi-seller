import { useState, type FormEvent } from 'react';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Input } from '@/shared/ui/Fields';
import { useAuth } from './AuthContext';

export function AuthPage() {
  const { needsSetup, refetch } = useAuth();
  const [username, setUsername] = useState(needsSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState(needsSetup ? '系统管理员' : '');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (needsSetup) {
        const { error } = await apiClient.POST('/api/auth/setup', {
          body: { username: username.trim(), display_name: displayName.trim(), password },
        });
        if (error) {
          setErrorMsg(extractErrorMessage(error, '初始化失败'));
          return;
        }
      } else {
        const { error } = await apiClient.POST('/api/auth/login', {
          body: { username: username.trim(), password },
        });
        if (error) {
          setErrorMsg(extractErrorMessage(error, '用户名或密码错误'));
          return;
        }
      }
      await refetch();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <Card className="w-full max-w-sm p-7 shadow-lg">
        <div className="space-y-1.5">
          <h1 className="sr-only">Lotmi system 控制台</h1>
          <img src="/lotmi-system-logo.svg" alt="Lotmi system" className="h-7 w-auto select-none" />
          <p className="text-xs text-muted-foreground">
            {needsSetup ? '创建初始管理员账号' : '请登录工作台'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">用户名</label>
            <Input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="例如 admin"
              autoFocus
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
                required
              />
            </div>
          ) : null}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">密码（可留空）</label>
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={needsSetup ? '可留空（无密码）' : '无密码可直接点击登录'}
            />
          </div>

          {errorMsg ? (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {errorMsg}
            </div>
          ) : null}

          <Button type="submit" className="w-full" size="lg" disabled={submitting}>
            {submitting ? '提交中…' : needsSetup ? '创建管理员并进入工作台' : '进入工作台'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
