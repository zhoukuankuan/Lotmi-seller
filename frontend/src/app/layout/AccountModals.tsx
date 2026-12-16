import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { Button } from '@/shared/ui/Button';
import { Input } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { Tabs } from '@/shared/ui/Tabs';

function FormError({ text }: { text: string | null }) {
  return text ? <div className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{text}</div> : null;
}

export function AccountSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'profile' | 'password'>('profile');

  const [name, setName] = useState(user?.display_name ?? '');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdDone, setPwdDone] = useState(false);

  const profileMutation = useMutation({
    mutationFn: async () => {
      const { error: err } = await apiClient.PATCH('/api/auth/me', { body: { display_name: name.trim() } });
      if (err) throw err;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['auth-status'] });
      setProfileSaved(true);
    },
    onError: (err) => setProfileError(extractErrorMessage(err, '保存失败')),
  });

  const passwordMutation = useMutation({
    mutationFn: async () => {
      const { error: err } = await apiClient.POST('/api/auth/me/password', {
        body: { current_password: current, new_password: next },
      });
      if (err) throw err;
    },
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setConfirm('');
      setPwdDone(true);
    },
    onError: (err) => setPwdError(extractErrorMessage(err, '修改密码失败')),
  });

  const handleClose = () => {
    setProfileError(null);
    setProfileSaved(false);
    setCurrent('');
    setNext('');
    setConfirm('');
    setPwdError(null);
    setPwdDone(false);
    onClose();
  };

  return (
    <Modal open={open} title="个人设置" onClose={handleClose} widthClass="max-w-sm">
      <div className="space-y-4">
        <Tabs
          value={tab}
          onChange={(v) => {
            setTab(v);
            setProfileError(null);
            setProfileSaved(false);
            setPwdError(null);
          }}
          options={[
            { label: '基本资料', value: 'profile' },
            { label: '修改密码', value: 'password' },
          ]}
        />

        {tab === 'profile' ? (
          <form
            className="space-y-3.5"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              setProfileError(null);
              setProfileSaved(false);
              profileMutation.mutate();
            }}
          >
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">登录账号</label>
              <Input value={user?.username ?? ''} disabled />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">显示名称</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required autoFocus />
            </div>
            {profileSaved ? (
              <div className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-700">显示名称已更新。</div>
            ) : null}
            <FormError text={profileError} />
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={handleClose}>
                关闭
              </Button>
              <Button type="submit" disabled={profileMutation.isPending || !name.trim()}>
                保存资料
              </Button>
            </div>
          </form>
        ) : pwdDone ? (
          <div className="space-y-4">
            <p className="text-[13px] text-foreground">密码已更新，下次登录请使用新密码。</p>
            <div className="flex justify-end">
              <Button onClick={handleClose}>完成</Button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-3.5"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (next !== confirm) {
                setPwdError('两次输入的新密码不一致');
                return;
              }
              setPwdError(null);
              passwordMutation.mutate();
            }}
          >
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">当前密码</label>
              <Input
                type="password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                placeholder="当前未设置密码可留空"
                autoComplete="current-password"
                autoFocus
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">新密码</label>
              <Input
                type="password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                placeholder="留空表示不设密码"
                autoComplete="new-password"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">确认新密码</label>
              <Input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
              />
            </div>
            <FormError text={pwdError} />
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={handleClose}>
                取消
              </Button>
              <Button type="submit" disabled={passwordMutation.isPending}>
                确认修改
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
