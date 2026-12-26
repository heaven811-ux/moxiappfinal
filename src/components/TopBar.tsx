import { Bell, Bike, Clock, Compass, Headphones, History, User } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

export type AppSection = 'passenger' | 'driver' | 'tariffs' | 'history' | 'help';

interface TopBarProps {
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  isSignedIn: boolean;
  isAdmin?: boolean;
  userName?: string;
  onPrimaryAction: () => void;
  onSecretAdminTrigger?: () => void;
  unreadCount?: number;
  onOpenNotifications?: () => void;
  navigationLocked?: boolean;
  isNightMode?: boolean;
}

export function TopBar({
  activeSection,
  onSelectSection,
  isSignedIn,
  isAdmin = false,
  userName,
  onPrimaryAction,
  onSecretAdminTrigger,
  unreadCount = 0,
  onOpenNotifications,
  navigationLocked = false,
  isNightMode = false,
}: TopBarProps) {
  const navItems: { id: AppSection; label: string }[] = [
    { id: 'passenger', label: 'Pedir Moto' },
    { id: 'driver', label: 'Modo Piloto' },
    ...(isAdmin ? [{ id: 'tariffs' as const, label: 'Tarifas' }] : []),
    { id: 'history', label: 'Historial' },
    { id: 'help', label: 'Ayuda' },
  ];

  return (
    <>
      <header className={`sticky top-0 z-40 backdrop-blur-md border-b transition-colors ${isNightMode ? 'bg-slate-900/95 border-slate-800 text-slate-100' : 'bg-white/95 border-[#FEF08A] text-slate-900'}`}>
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            disabled={navigationLocked}
            onClick={() => {
              if (!navigationLocked) onSelectSection('passenger');
            }}
            onDoubleClick={() => {
              if (!navigationLocked) onSecretAdminTrigger?.();
            }}
            className={`flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 ${isNightMode ? 'focus-visible:ring-[#FACC15]' : 'focus-visible:ring-[#111827]'} rounded-xl pr-1 ${
              navigationLocked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
            }`}
          >
            <img
              src="/logo-moxi.png"
              alt="Logo Moxi"
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl border border-[#FEF08A] bg-white object-contain p-0.5 shadow-sm shrink-0"
            />
            <span className="flex flex-col items-start leading-none">
              <span className={`font-display text-xl font-extrabold tracking-tight ${isNightMode ? 'text-white' : 'text-[#111827]'}`}>
                Moxi
              </span>
              <span className={`hidden sm:block text-[10px] font-semibold mt-0.5 ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
                Tu moto-taxi seguro
              </span>
            </span>
          </button>

          <nav className={`hidden lg:flex items-center gap-6 text-sm font-medium ${isNightMode ? 'text-[#CBD5E1]' : 'text-slate-600'}`}>
            {navItems.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={navigationLocked}
                  onClick={() => {
                    if (!navigationLocked) onSelectSection(item.id);
                  }}
                  className={`py-2 transition-colors whitespace-nowrap shrink-0 border-b-[3px] inline-flex items-center gap-1.5 ${
                    navigationLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    isActive
                      ? 'text-[#FACC15] border-[#FACC15] font-bold'
                      : isNightMode ? 'text-slate-300 border-transparent hover:text-white' : 'text-slate-600 border-transparent hover:text-[#111827]'
                  }`}
                >
                  {item.id === 'help' && <Headphones className="w-4 h-4 shrink-0" />}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <PWAInstallButton compact />

            {isSignedIn && (
              <button
                type="button"
                disabled={navigationLocked}
                onClick={() => {
                  if (!navigationLocked) onOpenNotifications?.();
                }}
                aria-label="Notificaciones"
                className={`relative p-2.5 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                  navigationLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  isNightMode ? 'bg-slate-800 border-slate-700 text-amber-300 hover:bg-slate-700' : 'bg-[#FFFBEB] border-[#FEF08A] text-[#111827] hover:bg-[#FEFCE8]'
                }`}
              >
                <Bell className={`w-5 h-5 ${isNightMode ? 'text-white' : 'text-[#111827]'}`} />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white font-mono-tabular text-[10px] font-bold">
                    {unreadCount}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              disabled={navigationLocked}
              onClick={() => {
                if (!navigationLocked) onPrimaryAction();
              }}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#111827] rounded-xl hover:bg-black transition-colors whitespace-nowrap shrink-0 min-h-[40px] flex items-center gap-2 max-w-[160px] ${
                navigationLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <User className="w-4 h-4 text-[#FACC15] shrink-0" />
              <span className="truncate">
                {isSignedIn ? userName?.split(' ')[0] || 'Mi Perfil' : 'Iniciar Sesión'}
              </span>
            </button>
          </div>
        </div>
      </header>

      <nav
        aria-label="Navegación móvil"
        className={`lg:hidden fixed bottom-0 left-0 right-0 z-40 backdrop-blur-md border-t px-1.5 py-1 transition-colors ${
          isNightMode ? 'bg-slate-900/95 border-slate-800 text-slate-100' : 'bg-white/95 border-[#FEF08A] text-slate-900'
        }`}
      >
        <div
          className={`grid ${isAdmin ? 'grid-cols-5' : 'grid-cols-4'} gap-1 h-14 ${
            navigationLocked ? 'opacity-50 pointer-events-none' : ''
          }`}
        >
          <button
            type="button"
            disabled={navigationLocked}
            onClick={() => {
              if (!navigationLocked) onSelectSection('passenger');
            }}
            className={`flex flex-col items-center justify-center rounded-xl min-h-[44px] transition-colors ${
              activeSection === 'passenger'
                ? 'bg-[#FACC15] text-[#111827] font-bold'
                : isNightMode ? 'text-[#CBD5E1] font-medium hover:text-white' : 'text-slate-600 font-medium hover:text-[#111827]'
            }`}
          >
            <Compass className="w-5 h-5" />
            <span className="text-[10px] sm:text-[11px] mt-0.5 whitespace-nowrap">Viajar</span>
          </button>

          <button
            type="button"
            disabled={navigationLocked}
            onClick={() => {
              if (!navigationLocked) onSelectSection('driver');
            }}
            className={`flex flex-col items-center justify-center rounded-xl min-h-[44px] transition-colors ${
              activeSection === 'driver'
                ? 'bg-[#FACC15] text-[#111827] font-bold'
                : isNightMode ? 'text-[#CBD5E1] font-medium hover:text-white' : 'text-slate-600 font-medium hover:text-[#111827]'
            }`}
          >
            <Bike className="w-5 h-5" />
            <span className="text-[10px] sm:text-[11px] mt-0.5 whitespace-nowrap">Conductor</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              disabled={navigationLocked}
              onClick={() => {
                if (!navigationLocked) onSelectSection('tariffs');
              }}
              className={`flex flex-col items-center justify-center rounded-xl min-h-[44px] transition-colors ${
                activeSection === 'tariffs'
                  ? 'bg-[#FACC15] text-[#111827] font-bold'
                  : isNightMode ? 'text-[#CBD5E1] font-medium hover:text-white' : 'text-slate-600 font-medium hover:text-[#111827]'
              }`}
            >
              <Clock className="w-5 h-5" />
              <span className="text-[10px] sm:text-[11px] mt-0.5 whitespace-nowrap">Tarifas</span>
            </button>
          )}

          <button
            type="button"
            disabled={navigationLocked}
            onClick={() => {
              if (!navigationLocked) onSelectSection('history');
            }}
            className={`flex flex-col items-center justify-center rounded-xl min-h-[44px] transition-colors ${
              activeSection === 'history'
                ? 'bg-[#FACC15] text-[#111827] font-bold'
                : isNightMode ? 'text-[#CBD5E1] font-medium hover:text-white' : 'text-slate-600 font-medium hover:text-[#111827]'
            }`}
          >
            <History className="w-5 h-5" />
            <span className="text-[10px] sm:text-[11px] mt-0.5 whitespace-nowrap">Historial</span>
          </button>

          <button
            type="button"
            disabled={navigationLocked}
            onClick={() => {
              if (!navigationLocked) onSelectSection('help');
            }}
            className={`flex flex-col items-center justify-center rounded-xl min-h-[44px] transition-colors ${
              activeSection === 'help'
                ? 'bg-[#FACC15] text-[#111827] font-bold'
                : isNightMode ? 'text-[#CBD5E1] font-medium hover:text-white' : 'text-slate-600 font-medium hover:text-[#111827]'
            }`}
          >
            <Headphones className="w-5 h-5" />
            <span className="text-[10px] sm:text-[11px] mt-0.5 whitespace-nowrap">Ayuda</span>
          </button>
        </div>
      </nav>
    </>
  );
}
