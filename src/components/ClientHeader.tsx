import { useState } from 'react';
import { Menu, X } from 'lucide-react';

interface ClientHeaderProps {
  onScrollTo: (sectionId?: string) => void;
}

export function ClientHeader({ onScrollTo }: ClientHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const go = (sectionId?: string) => {
    onScrollTo(sectionId);
    setMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={() => go()}
          className="font-display text-lg font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0 rounded focus-visible:outline-2 focus-visible:outline-amber-600"
        >
          Balaji Generator Rental
        </button>

        <nav className="hidden md:flex items-center gap-7" aria-label="Customer navigation">
          <button
            type="button"
            onClick={() => go('booking-form')}
            className="py-2 text-sm font-medium text-slate-700 transition-colors hover:text-slate-950 whitespace-nowrap shrink-0"
          >
            Book Generator
          </button>
          <button
            type="button"
            onClick={() => go('fleet-options')}
            className="py-2 text-sm font-medium text-slate-600 transition-colors hover:text-slate-950 whitespace-nowrap shrink-0"
          >
            Generators
          </button>
          <button
            type="button"
            onClick={() => go('how-it-works')}
            className="py-2 text-sm font-medium text-slate-600 transition-colors hover:text-slate-950 whitespace-nowrap shrink-0"
          >
            How It Works
          </button>
          <button
            type="button"
            onClick={() => go('faq')}
            className="py-2 text-sm font-medium text-slate-600 transition-colors hover:text-slate-950 whitespace-nowrap shrink-0"
          >
            FAQ
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => go('booking-form')}
            className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-amber-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 whitespace-nowrap shrink-0"
          >
            Raise Query
          </button>

          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            className="inline-flex md:hidden items-center justify-center rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50"
          >
            {menuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <nav className="border-t border-slate-200 bg-white px-4 py-3 md:hidden" aria-label="Mobile navigation">
          <div className="flex flex-col space-y-1">
            <button
              type="button"
              onClick={() => go('booking-form')}
              className="w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Book Generator
            </button>
            <button
              type="button"
              onClick={() => go('fleet-options')}
              className="w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Generators
            </button>
            <button
              type="button"
              onClick={() => go('how-it-works')}
              className="w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => go('faq')}
              className="w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              FAQ
            </button>
          </div>
        </nav>
      )}
    </header>
  );
}
