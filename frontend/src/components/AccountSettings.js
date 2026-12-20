import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import apiClient from '@/lib/apiClient';
import { getAuthToken, sameSessionOwner, sessionHasExpiry, sessionSubject, setAuthToken } from '@/lib/auth';
import { clearDeletedAccountDeviceData } from '@/privacy/accountDeletionCleanup';
import '@/styles/guildTokens.css';
import {
  User, Mail, Lock, ArrowLeft, Save, Trash2, Shield,
  AlertTriangle, CheckCircle, Eye, EyeOff, RefreshCw, Dices, LogOut,
} from 'lucide-react';
import RouteLoadingScreen from '@/components/RouteLoadingScreen';
import PrivacyRightsPanel from '@/components/privacy/PrivacyRightsPanel';
import DiceRollerStylePicker from '@/components/dice3d/DiceRollerStylePicker';
import DiceRollFlicker from '@/components/DiceRollFlicker';

function confirmed(reply) {
  if (reply?.status !== 200 || reply.rqkOffline || reply.headers?.['x-rqk-offline-cache'] === '1'
    || !reply.data || reply.data.offline) throw new Error('Account response unconfirmed');
  return reply.data;
}

function AccountSettings({ username, onLogout }) {
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  // A practice roll to see the chosen dice animation. Settings is not a
  // character page, so it is never sent to a campaign's roll log.
  const [testRoll, setTestRoll] = useState(null);
  const rollTestDie = () => setTestRoll({ id: `settings-test-${Date.now()}`, value: 1 + Math.floor(Math.random() * 20) });
  const [loading, setLoading] = useState(true);
  const [savingAction, setSavingAction] = useState('');

  const [newEmail, setNewEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const saving = Boolean(savingAction);
  const profileSaving = savingAction === 'profile';
  const passwordSaving = savingAction === 'password';
  const passwordSetupSaving = savingAction === 'password-setup';
  const deleteSaving = savingAction === 'delete';
  const profileEmail = profile?.email || '';
  const googleOnlyAccount = profile?.auth_provider === 'google' && profile?.password_login_enabled === false;
  const profileChanged = useMemo(() => newEmail.trim() !== profileEmail, [newEmail, profileEmail]);

  const [attempt, setAttempt] = useState(0);
  const pending = useRef(false);
  const request = { rqkExpectedAccount: username };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setProfile(null);
    apiClient.get('/account/profile', { rqkExpectedAccount: username }).then(reply => {
      if (!active) return;
      const data = confirmed(reply);
      if (!username || data.username !== username
        || (data.email != null && typeof data.email !== 'string')
        || (data.auth_provider != null && typeof data.auth_provider !== 'string')
        || (data.password_login_enabled != null && typeof data.password_login_enabled !== 'boolean')) {
        throw new Error('Profile could not be verified');
      }
      setProfile(data);
      setNewEmail(data.email || '');
    }).catch(() => {
      if (active) setProfile(null);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [username, attempt]);

  // Hold a synchronous lock across confirmation and any device cleanup.
  // Never apply a delayed result to another sign-in on a shared device.
  const begin = action => {
    const token = getAuthToken();
    if (!profile || profile.username !== username || pending.current || !token || sessionSubject(token) !== username) return null;
    pending.current = true;
    setSavingAction(action);
    return () => getAuthToken() === token;
  };
  const finish = () => {
    pending.current = false;
    setSavingAction('');
  };

  const handleUpdateProfile = async event => {
    event.preventDefault();
    const email = newEmail.trim();
    if (email === profileEmail) return;
    const current = begin('profile');
    if (!current) return;
    try {
      const data = confirmed(await apiClient.put('/account/update', { email }, request));
      if (!current()) return;
      if (data.message !== 'Account updated successfully' || data.email !== (email.toLowerCase() || null)
          || (data.username != null && data.username !== username)) throw new Error();
      setProfile({ ...profile, email: data.email });
      setNewEmail(data.email || '');
      toast.success('Profile updated successfully!');
    } catch (error) {
      if (current()) toast.error(error?.formattedDetail || 'Profile update unconfirmed. Your edit is still here. Check your connection and try again.');
    } finally {
      finish();
    }
  };

  const handleChangePassword = async event => {
    event.preventDefault();
    if (!currentPassword || !newPassword) return toast.error('Please fill in all password fields');
    if (newPassword !== confirmPassword) return toast.error('New passwords do not match');
    if (newPassword.length < 8) return toast.error('Password must be at least 8 characters');

    const current = begin('password');
    if (!current) return;
    try {
      const data = confirmed(await apiClient.post('/account/change-password', {
        current_password: currentPassword, new_password: newPassword,
      }, request));
      if (!current()) return;
      if (data.message !== 'Password changed successfully' || typeof data.token !== 'string'
        || data.token === getAuthToken() || !sessionHasExpiry(data.token)
        || !sameSessionOwner(getAuthToken(), data.token)) {
        throw new Error();
      }
      setAuthToken(data.token);
      toast.success('Password changed successfully!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrentPassword(false);
      setShowNewPassword(false);
    } catch (error) {
      if (current()) toast.error(error?.formattedDetail || 'Password change unconfirmed. Check your sign-in before retrying.');
    } finally {
      finish();
    }
  };

  const handleSendPasswordSetup = async () => {
    if (!profileEmail || profileChanged) return;
    const current = begin('password-setup');
    if (!current) return;
    try {
      const data = confirmed(await apiClient.post('/auth/forgot-password', { email: profileEmail }, request));
      if (!current()) return;
      if (data.message !== 'If an account exists with this email, a reset link will be sent') throw new Error();
      toast.info('Setup link requested. Check your recovery inbox and spam folder.');
    } catch (error) {
      if (current()) toast.error(error?.formattedDetail || 'Could not confirm the password setup request.');
    } finally {
      finish();
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText !== 'DELETE' || !showDeleteConfirm) return;
    const current = begin('delete');
    if (!current) return;
    try {
      const data = confirmed(await apiClient.delete('/account/delete', request));
      if (!current()) return;
      if (data.message !== 'Account deleted' || data.username !== username || data.deleted?.users !== 1) throw new Error();
    } catch {
      if (current()) {
        setDeleteConfirmText('');
        toast.error('Account deletion unconfirmed. Check your account before trying again.');
      }
      finish();
      return;
    }
    // A device storage problem cannot undo an acknowledged server deletion.
    const cleared = await clearDeletedAccountDeviceData().catch(() => false);
    if (!current()) return;
    toast.success('Account deleted. Farewell, adventurer!');
    if (!cleared) toast.info('Some offline data may remain on this device.');
    onLogout();
    navigate('/');
  };

  if (loading) return <AccountSettingsLoading />;

  return (
    <div className="account-settings-page" style={pageStyle} aria-busy={saving ? 'true' : 'false'}>
      <div className="account-settings-container" style={containerStyle}>
        <div className="account-settings-header" style={headerStyle}>
          <Button onClick={() => navigate('/home')} className="btn-outline account-settings-back" style={backButtonStyle} data-testid="back-btn" disabled={saving} aria-label="Back to Home">
            <ArrowLeft size={18} aria-hidden="true" />
          </Button>
          <div>
            <h1 style={pageTitleStyle}>Account Settings</h1>
          </div>
          {onLogout && (
            <Button onClick={onLogout} className="btn-outline account-settings-logout" style={logoutButtonStyle} disabled={saving} data-testid="account-logout-btn">
              <LogOut size={16} aria-hidden="true" /> Log out
            </Button>
          )}
        </div>

        {!profile ? (
          <section className="account-settings-panel" style={panelStyle}>
            <p role="alert">Could not load your profile. Check your connection and try again.</p>
            <Button onClick={() => setAttempt(value => value + 1)} className="btn-outline" style={logoutButtonStyle}>Retry profile</Button>
          </section>
        ) : (
          <section className="account-settings-panel" style={panelStyle} aria-busy={profileSaving ? 'true' : 'false'}>
            <SectionHeader icon={User} title="Profile Information" />
            <form onSubmit={handleUpdateProfile}>
              <div style={{ display: 'grid', gap: '20px' }}>
                <FieldLabel icon={User} text="Username" htmlFor="profile-username" />
                <Input type="text" value={profile.username} disabled readOnly placeholder="Username" id="profile-username" data-testid="profile-username" />
                <p style={helpTextStyle}>Usernames can’t be changed yet.</p>

                <FieldLabel icon={Mail} text="Recovery Email (optional)" htmlFor="profile-email" />
                <Input type="email" value={newEmail} disabled={saving} onChange={(e) => setNewEmail(e.target.value)} placeholder="you@example.com" id="profile-email" data-testid="profile-email" />
                <p style={helpTextStyle}>Used to reset your password if you forget it.</p>

                <Button type="submit" disabled={saving || !profileChanged} className="btn-primary account-settings-primary" style={busyButtonStyle(profileSaving, !profileChanged)} data-testid="save-profile-btn">
                  {profileSaving ? <RefreshCw size={16} style={spinStyle} /> : <Save size={16} />}
                  {profileSaving ? 'Saving profile…' : profileChanged ? 'Save profile changes' : 'Profile up to date'}
                </Button>
              </div>
            </form>
          </section>
        )}

        <section className="account-settings-panel" style={panelStyle} data-testid="dice-roller-settings">
          <SectionHeader icon={Dices} title="Dice roller" />
          <p style={{ ...helpTextStyle, margin: '0 0 16px' }}>Changes the look only. Saved on this device.</p>
          <DiceRollerStylePicker onTestRoll={rollTestDie} />
          {testRoll && (
            <DiceRollFlicker
              show
              rollId={testRoll.id}
              rolls={[{ sides: 20, result: testRoll.value }]}
              total={testRoll.value}
              label="Test roll"
              isCrit={testRoll.value === 20}
              isFumble={testRoll.value === 1}
              onComplete={() => setTestRoll(null)}
            />
          )}
        </section>

        {profile && (
          <section className="account-settings-panel" style={panelStyle} aria-busy={passwordSaving || passwordSetupSaving ? 'true' : 'false'}>
            <SectionHeader icon={Shield} title={googleOnlyAccount ? "Password & Google Sign-in" : "Change Password"} />
            {googleOnlyAccount ? (
              <div style={{ display: 'grid', gap: '16px' }}>
                <p style={helpTextStyle}>
                  This account signs in with Google, so there is no current Rookie Quest password to enter.
                  {profileEmail ? ' You can create a password by sending a secure setup link to your recovery email.' : ' Add and save a recovery email above if you also want to create a Rookie Quest password.'}
                </p>
                <Button
                  type="button"
                  onClick={handleSendPasswordSetup}
                  disabled={saving || !profileEmail || profileChanged}
                  className="btn-primary account-settings-primary"
                  style={busyButtonStyle(passwordSetupSaving, !profileEmail || profileChanged)}
                  data-testid="google-password-setup-btn"
                >
                  {passwordSetupSaving ? <RefreshCw size={16} style={spinStyle} /> : <Mail size={16} />}
                  {passwordSetupSaving ? 'Sending setup email…' : profileChanged ? 'Save your email first' : profileEmail ? 'Email me a password setup link' : 'Add a recovery email first'}
                </Button>
              </div>
            ) : (
              <form onSubmit={handleChangePassword}>
                <div style={{ display: 'grid', gap: '20px' }}>
                  <div>
                    <FieldLabel icon={Lock} text="Current Password" htmlFor="current-password" />
                    <PasswordInput value={currentPassword} setValue={setCurrentPassword} show={showCurrentPassword} setShow={setShowCurrentPassword} placeholder="Enter current password" testId="current-password" disabled={saving} />
                  </div>

                  <div>
                    <FieldLabel icon={Lock} text="New Password" htmlFor="new-password" />
                    <PasswordInput value={newPassword} setValue={setNewPassword} show={showNewPassword} setShow={setShowNewPassword} placeholder="Enter new password (min. 8 characters)" testId="new-password" disabled={saving} />
                  </div>

                  <div>
                    <FieldLabel icon={CheckCircle} text="Confirm New Password" htmlFor="confirm-password" />
                    <Input type="password" value={confirmPassword} disabled={saving} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Confirm new password" id="confirm-password" data-testid="confirm-password" />
                    {newPassword && confirmPassword && (
                      <div style={{ marginTop: '8px', fontSize: '12px', color: newPassword === confirmPassword ? 'var(--rq-success, #2E8B57)' : 'var(--rq-danger, #C1121F)', fontWeight: 800 }}>
                        {newPassword === confirmPassword ? '✓ Passwords match' : '✗ Passwords do not match'}
                      </div>
                    )}
                  </div>

                  <Button type="submit" disabled={saving || !currentPassword || !newPassword || newPassword !== confirmPassword} className="btn-primary account-settings-primary" style={busyButtonStyle(passwordSaving)} data-testid="change-password-btn">
                    {passwordSaving ? <RefreshCw size={16} style={spinStyle} /> : <Lock size={16} />}
                    {passwordSaving ? 'Changing password…' : 'Change Password'}
                  </Button>
                </div>
              </form>
            )}
          </section>
        )}

        <PrivacyRightsPanel key={profile?.username || username} username={profile?.username || username} />

        {/* Privacy & Data controls are placed here, above the Danger Zone,
            so account deletion is always the last thing on the page. */}
        <div className="account-settings-privacy-slot" data-testid="account-privacy-slot" />

        {profile && (
          <section className="account-settings-panel account-settings-danger" style={dangerPanelStyle} aria-busy={deleteSaving ? 'true' : 'false'}>
            <SectionHeader icon={AlertTriangle} title="Danger Zone" danger />
            <p style={dangerTextStyle}>
              Deleting your account permanently removes your characters and campaigns you own, including shared campaign content. This cannot be undone. Backups, downloaded copies and some support records may remain.
            </p>

            {!showDeleteConfirm ? (
              <Button onClick={() => setShowDeleteConfirm(true)} disabled={saving} className="account-settings-danger-button" style={dangerButtonStyle} data-testid="delete-account-btn">
                <Trash2 size={16} style={{ marginRight: '8px' }} />
                Delete Account
              </Button>
            ) : (
              <div style={confirmBoxStyle}>
                <p style={{ color: 'var(--rq-danger, #C1121F)', marginBottom: '12px', fontWeight: 900 }}>
                  Type "DELETE" to confirm.
                </p>
                <Input type="text" value={deleteConfirmText} disabled={saving} onChange={(e) => setDeleteConfirmText(e.target.value.toUpperCase())} placeholder="Type DELETE" style={{ marginBottom: '12px' }} aria-label="Type DELETE to confirm" data-testid="delete-confirm-input" />
                <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                  <Button onClick={handleDeleteAccount} disabled={saving || deleteConfirmText !== 'DELETE'} className="account-settings-danger-button" style={busyDeleteButtonStyle(deleteSaving)} data-testid="confirm-delete-btn">
                    {deleteSaving ? <RefreshCw size={16} style={spinStyle} /> : <Trash2 size={16} />}
                    {deleteSaving ? 'Deleting account…' : 'Permanently Delete'}
                  </Button>
                  <Button onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(''); }} disabled={saving} className="btn-outline">
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}

        <p style={{ ...helpTextStyle, margin: '8px 0 0', textAlign: 'center' }}>
          <a href="/credits" onClick={(event) => { event.preventDefault(); navigate('/credits'); }} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 8px', color: 'var(--guild-hi)' }} data-testid="account-credits-link">Credits &amp; licences</a>
        </p>
      </div>
      <style>{accountSettingsCss}</style>
    </div>
  );
}

function AccountSettingsLoading() {
  return (
    <RouteLoadingScreen
      label="Account settings are loading"
      status="Opening your account settings…"
      description="Checking profile details, recovery email and account security controls."
    />
  );
}

function SectionHeader({ icon: Icon, title, danger = false }) {
  return (
    <div style={sectionHeaderStyle}>
      <Icon size={24} color={danger ? 'var(--rq-danger, #ff6b6b)' : 'var(--guild-hi)'} />
      <h2 style={{ ...sectionTitleStyle, color: danger ? 'var(--rq-danger, #ff6b6b)' : 'var(--guild-text)' }}>{title}</h2>
    </div>
  );
}

function FieldLabel({ icon: Icon, text, htmlFor }) {
  return (
    <label htmlFor={htmlFor} style={labelStyle}>
      <Icon size={14} />
      {text}
    </label>
  );
}

function PasswordInput({ value, setValue, show, setShow, placeholder, testId, disabled = false }) {
  return (
    <div className="account-password-wrap" style={{ position: 'relative' }}>
      <Input type={show ? 'text' : 'password'} value={value} disabled={disabled} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} id={testId} data-testid={testId} />
      <button type="button" onClick={() => setShow(!show)} disabled={disabled} className="account-password-toggle" style={eyeButtonStyle} aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

const pageStyle = { minHeight: '100vh', background: 'transparent', padding: '20px', color: 'var(--guild-text)' };
const containerStyle = { maxWidth: '800px', margin: '0 auto' };
const headerStyle = { display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '28px' };
const backButtonStyle = { padding: '8px 16px', borderRadius: '12px' };
const logoutButtonStyle = { marginLeft: 'auto', minHeight: '44px', display: 'inline-flex', alignItems: 'center', gap: '8px' };
const pageTitleStyle = { fontSize: '28px', fontWeight: 700, color: 'var(--guild-text)', fontFamily: 'var(--guild-font-display)', margin: 0 };
const panelStyle = { background: 'var(--guild-box)', border: '1px solid transparent', borderRadius: '16px', padding: '24px', marginBottom: '24px', boxShadow: 'var(--guild-box-glow)' };
const sectionHeaderStyle = { display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' };
const sectionTitleStyle = { fontSize: '20px', fontWeight: 700, fontFamily: 'var(--guild-font-display)', margin: 0 };
const labelStyle = { color: 'var(--guild-muted)', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', fontWeight: 700 };
const helpTextStyle = { margin: '-10px 0 0', color: 'var(--guild-muted)', fontSize: '13px', lineHeight: 1.45 };
const buttonFitStyle = { width: 'fit-content', borderRadius: '12px', display: 'inline-flex', alignItems: 'center', gap: 8 };
const eyeButtonStyle = { position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--guild-muted)', cursor: 'pointer' };
const dangerPanelStyle = { ...panelStyle, background: 'var(--guild-bg)', border: '1px solid rgba(255, 107, 107, 0.55)', boxShadow: 'inset 0 0 18px -8px rgba(255, 107, 107, 0.45)' };
const dangerTextStyle = { color: 'var(--guild-muted)', marginBottom: '16px', fontSize: '14px', lineHeight: 1.55 };
const dangerButtonStyle = { background: 'transparent', border: '1px solid var(--rq-danger, #ff6b6b)', color: 'var(--rq-danger, #ff6b6b)', borderRadius: '12px' };
const confirmBoxStyle = { background: 'var(--guild-bg-deep)', padding: '20px', borderRadius: '12px', border: '1px solid rgba(255, 107, 107, 0.45)' };
const confirmDeleteButtonStyle = { background: 'var(--rq-danger, #C1121F)', border: 'none', color: 'white', borderRadius: '12px', display: 'inline-flex', alignItems: 'center', gap: 8 };
const spinStyle = { animation: 'rqAccountSettingsSpin 0.9s linear infinite' };
const accountSettingsCss = `
  @keyframes rqAccountSettingsSpin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .account-settings-page svg { animation: none !important; }
  }
`;

function busyButtonStyle(isBusy, isQuiet = false) {
  return { ...buttonFitStyle, opacity: isBusy || isQuiet ? 0.72 : 1, cursor: isBusy ? 'progress' : isQuiet ? 'not-allowed' : 'pointer' };
}

function busyDeleteButtonStyle(isBusy) {
  return { ...confirmDeleteButtonStyle, opacity: isBusy ? 0.78 : 1, cursor: isBusy ? 'progress' : 'pointer' };
}

export default AccountSettings;
