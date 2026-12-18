// Home's title. Log out lives on the Account page; the dashboard reloads on
// every visit and offers Retry if loading fails, so no buttons are needed here.
export default function UnifiedDashboardHeader({ username }) {
  return (
    <header className="unified-dashboard-header unified-dashboard-header--simple">
      <div className="dashboard-brand-row">
        <h1>Your Adventure Hub</h1>
        <p className="dashboard-muted">Welcome back, <strong>{username || 'User'}</strong>.</p>
      </div>
    </header>
  );
}
