import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  Award,
  BarChart3,
  BookOpen,
  BookOpenCheck,
  Briefcase,
  CalendarClock,
  ClipboardCheck,
  Contact,
  FileQuestion,
  FileUp,
  GraduationCap,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  ScrollText,
  Settings,
  SquarePen,
  Users,
} from 'lucide-react';
import type { Permission } from '@sms/shared';

export interface NavItem {
  path: string;
  labelKey: string;
  icon: LucideIcon;
  /** Shown if the user has ANY of these. Empty = every signed-in user. */
  anyOf: Permission[];
  /** Not built yet: shown with a "Soon" label so the roadmap is visible but honest. */
  soon?: boolean;
}

export interface NavGroup {
  labelKey: string;
  items: NavItem[];
}

/** Role-aware navigation, grouped by area. Visibility is a UX hint; the API is the security boundary. */
export const NAV_GROUPS: NavGroup[] = [
  {
    labelKey: 'navGroups.overview',
    items: [
      { path: '/', labelKey: 'nav.dashboard', icon: LayoutDashboard, anyOf: [] },
      { path: '/announcements', labelKey: 'nav.announcements', icon: Megaphone, anyOf: ['announcements.read'] },
    ],
  },
  {
    labelKey: 'navGroups.teaching',
    items: [
      { path: '/timetable', labelKey: 'nav.timetable', icon: CalendarClock, anyOf: ['timetable.read'] },
      {
        path: '/attendance',
        labelKey: 'nav.attendance',
        icon: ClipboardCheck,
        anyOf: ['attendance.record.scoped', 'attendance.correct', 'students.read.all'],
      },
      {
        path: '/learning',
        labelKey: 'nav.learning',
        icon: BookOpen,
        anyOf: ['learning.manage.scoped', 'learning.manage.all', 'learning.read.all', 'learning.read.own'],
      },
      {
        path: '/students',
        labelKey: 'nav.students',
        icon: GraduationCap,
        anyOf: ['students.read.scoped', 'students.read.all'],
      },
      {
        path: '/questions',
        labelKey: 'nav.questions',
        icon: FileQuestion,
        anyOf: ['questions.author', 'questions.review'],
      },
      {
        path: '/exams',
        labelKey: 'nav.exams',
        icon: SquarePen,
        anyOf: ['marks.enter.scoped', 'marks.moderate', 'results.approve', 'results.publish', 'exams.manage'],
      },
      { path: '/results', labelKey: 'nav.results', icon: Award, anyOf: ['results.read.own'] },
    ],
  },
  {
    labelKey: 'navGroups.people',
    items: [
      { path: '/staff', labelKey: 'nav.staff', icon: Briefcase, anyOf: ['staff.read'] },
      { path: '/guardians', labelKey: 'nav.guardians', icon: Contact, anyOf: ['guardians.link.manage'] },
      { path: '/certificates', labelKey: 'nav.certificates', icon: Award, anyOf: ['certificates.issue', 'certificates.revoke'] },
      { path: '/imports', labelKey: 'nav.imports', icon: FileUp, anyOf: ['students.manage', 'staff.manage', 'guardians.link.manage'] },
    ],
  },
  {
    labelKey: 'navGroups.administration',
    items: [
      { path: '/academic', labelKey: 'nav.academic', icon: BookOpenCheck, anyOf: ['academic.structure.read'] },
      { path: '/users', labelKey: 'nav.users', icon: Users, anyOf: ['users.read'] },
      { path: '/settings', labelKey: 'nav.settings', icon: Settings, anyOf: ['school.settings.read'] },
      { path: '/analytics', labelKey: 'nav.analytics', icon: BarChart3, anyOf: ['analytics.read'] },
      { path: '/audit', labelKey: 'nav.audit', icon: ScrollText, anyOf: ['audit.read'] },
      { path: '/status', labelKey: 'nav.status', icon: Activity, anyOf: ['ops.status.read'] },
      { path: '/support', labelKey: 'nav.support', icon: LifeBuoy, anyOf: ['support.manage'] },
    ],
  },
];

/** Flat list (routing, breadcrumbs). */
export const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);
