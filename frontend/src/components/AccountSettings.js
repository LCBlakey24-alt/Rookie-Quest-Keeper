import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import apiClient from '@/lib/apiClient';
import { getAuthToken, getStoredAuthUsername, setAuthToken } from '@/lib/auth';
import '@/styles/guildTokens.css';
import {
  User, Mail, Lock, ArrowLeft, Save, Trash2, Shield,
  AlertTriangle, CheckCircle, Eye, EyeOff, RefreshCw, Dices, LogOut, Download,
} from 'lucide-react';
import RouteLoadingScreen from '@/components/RouteLoadingScreen';
import PrivacyRightsPanel from '@/components/privacy/PrivacyRightsPanel';
import DiceRollerStylePicker from '@/components/dice3d/DiceRollerStylePicker';
import DiceRollFlicker from '@/components/DiceRollFlicker';

function AccountSettings({ username, onLogout, onUsernameChange }) {
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  // A practice roll to see the chosen dice animation. Settings is not a
  // character page, so it is never sent to a campaign's roll log.
  const [testRoll, setTestRoll] = useState(null);
  const rollTestDie = () => setTestRoll({ id: `settings-test-${Date.now()}`, value: 1 + Math.floor(Math.random() * 20) });
  const [loading, setLoading] = useState(true);
  const [savingAction, setSavingAction] = useState('');

  const [newUsername, setNewUsername] = useState('');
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

  useEffect(() => {
    fetchProfile();
  }, []);

  const fetchProfile = async () => {
    try {
      setLoading(true);
      const response = await apiClient.get('/account/profile');
      setProfile(response.data);
      setNewUsername(response.data.username || username || '');
      setNewEmail(response.data.email || '');
    } catch (error) {
      toast.error(error?.formattedDetail || error?.response?.data?.detail || 'Failed to load profile');
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateProfile = async (e) => {
    e.preventDefault();

    const updates = {};
    if (newEmail.trim() !== profileEmail) updates.email = newEmail.trim();

    if (Object.keys(updates).length === 0) {
      toast.info('No changes to save');
      return;
    }

    setSavingAction('profile');
    try {
      const response = await apiClient.put('/account/update', updates);
      const nextProfile = {
        ...profile,
        username: response.data.username || profile?.username || newUsername,
        email: response.data.email || '',
      };
      setProfile(nextProfile);
      setNewEmail(nextProfile.email || '');
      if (response.data.username && response.data.username !== username) onUsernameChange?.(response.data.username);
      toast.success('Profile updated successfully!');
    } catch (error) {
      toast.error(error?.formattedDetail || error?.response?.data?.detail || 'Failed to update profile');
    } finally {
      setSavingAction('');
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();

    if (!currentPassword || !newPassword) {
      toast.error('Please fill in all password fields');
      return;
    }

    if (newPassword !== confirmPassword) {
      toast.error('New passwords do not match');
      return;
    }

    if (newPassword.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }

    setSavingAction('password');
    try {
      const response = await apiClient.post('/account/change-password', {
        current_password: currentPassword,
        new_password: newPassword,
      });
      // Changing the password signs out every other device; keep this one
      // signed in with the fresh token the server returns.
      if (response?.data?.token) setAuthToken(response.data.token);

      toast.success('Password changed successfully!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrentPassword(false);
      setShowNewPassword(false);
    } catch (error) {
      toast.error(error?.formattedDetail || error?.response?.data?.detail || 'Failed to change password');
    } finally {
      setSavingAction('');
    }
  };

  const handleSendPasswordSetup = async () => {
    if (!profileEmail) {
      toast.error('Add and save a recovery email first');
      return;
    }

    setSavingAction('password-setup');
    try {
      await apiClient.post('/auth/forgot-password', { email: profileEmail });
      toast.success('Password setup email sent. Check your inbox for the reset link.');
    } catch (error) {
      toast.error(error?.formattedDetail || error?.response?.data?.detail || 'Failed to send password setup email');
    } finally {
      setSavingAction('');
    }
  };

  const handleExportAccountData = async () => {
    const requestedToken = getAuthToken();
    const requestedUsername = getStoredAuthUsername();
    if (!requestedToken || !requestedUsername) {
      toast.error('Please sign in again before exporting your data.');
      return;
    }

    setSavingAction('export');
    try {
      // The export URL is excluded from offline caches. Never serve someone
      // else's data when accounts switch while a request is in flight.
      const response = await apiClient.get('/auth/me/export', {
        timeout: 45000,
        rqkExpectedAuthScope: `user:${requestedUsername.toLowerCase()}`,
      });
      if (getAuthToken() !== requestedToken || getStoredAuthUsername() !== requestedUsername) {
        throw new Error('The signed-in account changed during export. Please try again.');
      }
      const exportData = response?.data;
      if (exportData?.format !== 'rookiequestkeeper-personal-data-v1'
          || exportData?.account?.username !== requestedUsername
          || !Array.isArray(exportData.campaigns_created)
          || !Array.isArray(exportData.records?.player_characters)
          || !Object.values(exportData.records).every(Array.isArray)) {
        throw new Error('Could not verify the downloaded account data.');
      }
      const file = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(file);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `rookie-quest-keeper-account-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
      toast.success('Export prepared. Check your browser downloads.');
    } catch (error) {
      toast.error(error?.formattedDetail || error?.response?.data?.detail || error?.message || 'Could not export your data.');
    } finally {
      setSavingAction('');
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText !== 'DELETE') {
      toast.error('Please type DELETE to confirm');
      return;
    }

    setSavingAction('delete');
    try {
      await apiClient.delete('/account/delete');
      toast.success('Account deleted. Farewell, adventurer!');
      onLogout();
      navigate('/');
    } catch (error) {
      toast.error(error?.formattedDetail || error?.response?.data?.detail || 'Failed to delete account');
      setSavingAction('');
    }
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

        <section className="account-settings-panel" style={panelStyle} aria-busy={profileSaving ? 'true' : 'false'}>
          <SectionHeader icon={User} title="Profile Information" />
          <form onSubmit={handleUpdateProfile}>
            <div style={{ display: 'grid', gap: '20px' }}>
              <FieldLabel icon={User} text="Username" />
              <Input type="text" value={newUsername} disabled readOnly placeholder="Username" data-testid="profile-username" />
              <p style={helpTextStyle}>Usernames can’t be changed yet.</p>

              <FieldLabel icon={Mail} text="Recovery Email (optional)" />
              <Input type="email" value={newEmail} disabled={saving} onChange={(e) => setNewEmail(e.target.value)} placeholder="parent-or-guardian@email.com" data-testid="profile-email" />
              <p style={helpTextStyle}>Used to reset your password if you forget it.</p>

              <Button type="submit" disabled={saving || !profileChanged} className="btn-primary account-settings-primary" style={busyButtonStyle(profileSaving, !profileChanged)} data-testid="save-profile-btn">
                {profileSaving ? <RefreshCw size={16} style={spinStyle} /> : <Save size={16} />}
                {profileSaving ? 'Saving profile…' : profileChanged ? 'Save profile changes' : 'Profile up to date'}
              </Button>
            </div>
          </form>
        </section>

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
                disabled={saving || !profileEmail}
                className="btn-primary account-settings-primary"
                style={busyButtonStyle(passwordSetupSaving, !profileEmail)}
                data-testid="google-password-setup-btn"
              >
                {passwordSetupSaving ? <RefreshCw size={16} style={spinStyle} /> : <Mail size={16} />}
                {passwordSetupSaving ? 'Sending setup email…' : profileEmail ? 'Email me a password setup link' : 'Add a recovery email first'}
              </Button>
            </div>
          ) : (
            <form onSubmit={handleChangePassword}>
              <div style={{ display: 'grid', gap: '20px' }}>
                <div>
                  <FieldLabel icon={Lock} text="Current Password" />
                  <PasswordInput value={currentPassword} setValue={setCurrentPassword} show={showCurrentPassword} setShow={setShowCurrentPassword} placeholder="Enter current password" testId="current-password" disabled={saving} />
                </div>

                <div>
                  <FieldLabel icon={Lock} text="New Password" />
                  <PasswordInput value={newPassword} setValue={setNewPassword} show={showNewPassword} setShow={setShowNewPassword} placeholder="Enter new password (min. 8 characters)" testId="new-password" disabled={saving} />
                </div>

                <div>
                  <FieldLabel icon={CheckCircle} text="Confirm New Password" />
                  <Input type="password" value={confirmPassword} disabled={saving} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Confirm new password" data-testid="confirm-password" />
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

        <section className="account-settings-panel" style={panelStyle} aria-label="Your information">
          <SectionHeader icon={Download} title="Your Information" />
          <p style={{ ...helpTextStyle, margin: '0 0 15px' }}>
            Download a JSON copy of your account details, personal characters, notes,
            homebrew and basic campaign information. This self-service file excludes
            other players' private records and shared rosters. For additional data
            requests, use the contact information in the Privacy Notice.
          </p>
          <Button
            type="button"
            onClick={handleExportAccountData}
            disabled={saving}
            className="btn-outline"
            style={busyButtonStyle(savingAction === 'export')}
            aria-busy={savingAction === 'export' ? 'true' : 'false'}
            data-testid="export-account-data-btn"
          >
            {savingAction === 'export'
              ? <RefreshCw size={16} style={spinStyle} />
              : <Download size={16} />}
            {savingAction === 'export' ? 'Preparing export…' : 'Download My Data'}
          </Button>
        </section>

        <PrivacyRightsPanel key={profile?.username || username} username={profile?.username || username} />

        {/* Privacy & Data controls are placed here, above the Danger Zone,
            so account deletion is always the last thing on the page. */}
        <div className="account-settings-privacy-slot" data-testid="account-privacy-slot" />

        <section className="account-settings-panel account-settings-danger" style={dangerPanelStyle} aria-busy={deleteSaving ? 'true' : 'false'}>
          <SectionHeader icon={AlertTriangle} title="Danger Zone" danger />
          <p style={dangerTextStyle}>
            Deleting your account removes your active account records and the campaigns you own. Other players keep their own characters. Some copies may remain temporarily in backups, provider systems or records kept for legal reasons; see the Privacy Notice for retention information. This action cannot be undone.
          </p>

          {!showDeleteConfirm ? (
            <Button onClick={() => setShowDeleteConfirm(true)} disabled={saving} className="account-settings-danger-button" style={dangerButtonStyle} data-testid="delete-account-btn">
              <Trash2 size={16} style={{ marginRight: '8px' }} />
              Delete Account
            </Button>
          ) : (
            <div style={confirmBoxStyle}>
              <p style={{ color: 'var(--rq-danger, #C1121F)', marginBottom: '12px', fontWeight: 900 }}>
                Type "DELETE" to confirm:
              </p>
              <Input type="text" value={deleteConfirmText} disabled={saving} onChange={(e) => setDeleteConfirmText(e.target.value.toUpperCase())} placeholder="Type DELETE" style={{ marginBottom: '12px' }} data-testid="delete-confirm-input" />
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
        <p style={{ ...helpTextStyle, margin: '8px 0 0', textAlign: 'center' }}>
          <a href="/privacy" onClick={(event) => { event.preventDefault(); navigate('/privacy'); }} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 8px', color: 'var(--guild-hi)' }}>Privacy Notice</a>
          {' · '}<a href="/terms" onClick={(event) => { event.preventDefault(); navigate('/terms'); }} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 8px', color: 'var(--guild-hi)' }}>Terms</a>
          {' · '}<a href="/cookies" onClick={(event) => { event.preventDefault(); navigate('/cookies'); }} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 8px', color: 'var(--guild-hi)' }}>Cookies &amp; Storage</a>
          {' · '}<a href="/credits" onClick={(event) => { event.preventDefault(); navigate('/credits'); }} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 8px', color: 'var(--guild-hi)' }} data-testid="account-credits-link">Credits &amp; licences</a>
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

function FieldLabel({ icon: Icon, text }) {
  return (
    <label style={labelStyle}>
      <Icon size={14} />
      {text}
    </label>
  );
}

function PasswordInput({ value, setValue, show, setShow, placeholder, testId, disabled = false }) {
  return (
    <div className="account-password-wrap" style={{ position: 'relative' }}>
      <Input type={show ? 'text' : 'password'} value={value} disabled={disabled} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} data-testid={testId} />
      <button type="button" onClick={() => setShow(!show)} disabled={disabled} className="account-password-toggle" style={eyeButtonStyle} aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

// Neon Coast on a Dusk sky (DESIGN_SYSTEM §3): panels are the deep blue with
// a thin edge and a soft glow inside; the danger zone keeps its semantic red.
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
