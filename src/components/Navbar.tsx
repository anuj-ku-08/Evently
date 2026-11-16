import type { UserRole } from '../types/evently';

export type AppView = 'discover' | 'wallet' | 'organizer' | 'scanner' | 'admin';

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  isAuthenticated: boolean;
  role?: UserRole;
  userName?: string;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function Navbar({
  activeView,
  onNavigate,
  isAuthenticated,
  role,
  onOpenAuth,
  onLogout,
}: NavbarProps) {
  const navItems: Array<{ id: AppView; label: string; visible: boolean }> = [
    { id: 'discover', label: 'Discover', visible: true },
    { id: 'wallet', label: 'My Passes', visible: isAuthenticated },
    {
      id: 'organizer',
      label: 'Organizer Studio',
      visible: isAuthenticated && (role === 'ORGANIZER' || role === 'ADMIN'),
    },
    {
      id: 'scanner',
      label: 'Gate Scanner',
      visible: isAuthenticated && (role === 'STAFF' || role === 'ADMIN'),
    },
    {
      id: 'admin',
      label: 'Admin Hub',
      visible: isAuthenticated && role === 'ADMIN',
    },
  ];

  const visibleItems = navItems.filter((item) => item.visible);

  return (
    <header className="sticky top-0 z-40 border-b border-white/20 bg-black/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-6">
        <button
          type="button"
          onClick={() => onNavigate('discover')}
          className="font-display text-2xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-white"
        >
          Evently
        </button>

        <nav className="hidden md:flex items-center gap-7" aria-label="Primary navigation">
          {visibleItems.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer pb-0.5 ${
                  active
                    ? 'text-white border-b border-white'
                    : 'text-white/65 hover:text-white border-b border-transparent'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          {isAuthenticated ? (
            <button
              type="button"
              onClick={onLogout}
              className="border border-white/30 bg-black px-5 py-2.5 text-xs font-semibold tracking-wider text-white uppercase transition-colors duration-150 hover:bg-[#111111] hover:border-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="border border-white bg-white px-5 py-2.5 text-xs font-semibold tracking-wider text-black uppercase transition-colors duration-150 hover:bg-white/90 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          )}
        </div>
      </div>

      {/* Compact mobile navigation row */}
      {visibleItems.length > 1 && (
        <nav
          className="flex md:hidden items-center gap-5 overflow-x-auto border-t border-white/10 px-6 py-2"
          aria-label="Mobile navigation"
        >
          {visibleItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                activeView === item.id ? 'text-white underline underline-offset-4' : 'text-white/65'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      )}
    </header>
  );
}
