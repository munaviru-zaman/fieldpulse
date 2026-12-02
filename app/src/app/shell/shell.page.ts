import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import {
  IonButton,
  IonContent,
  IonFooter,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonMenu,
  IonMenuToggle,
  IonNote,
  IonRouterOutlet,
  IonSplitPane,
  MenuController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  barChartOutline,
  cartOutline,
  cubeOutline,
  ellipsisHorizontal,
  funnelOutline,
  gridOutline,
  locationOutline,
  logOutOutline,
  mapOutline,
  peopleOutline,
  settingsOutline,
  storefrontOutline,
  todayOutline,
  walletOutline,
  sparklesOutline,
} from 'ionicons/icons';

import { AuthService, ROLE_LABEL } from '../core/auth.service';
import { NAV } from '../core/nav';

@Component({
  selector: 'app-shell',
  templateUrl: 'shell.page.html',
  styleUrls: ['shell.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    RouterLinkActive,
    IonSplitPane,
    IonMenu,
    IonContent,
    IonList,
    IonMenuToggle,
    IonItem,
    IonIcon,
    IonLabel,
    IonNote,
    IonFooter,
    IonButton,
    IonRouterOutlet,
  ],
})
export class ShellPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly menu = inject(MenuController);

  readonly profile = this.auth.profile;
  readonly items = computed(() => {
    const role = this.auth.role();
    const modules = this.auth.profile()?.settings.modules;
    return role ? NAV[role].filter((i) => !i.module || modules?.[i.module] !== false) : [];
  });
  readonly tabs = computed(() => this.items().filter((i) => i.tab && i.path));
  readonly roleLabel = computed(() => {
    const role = this.auth.role();
    return role ? ROLE_LABEL[role] : '';
  });
  readonly initials = computed(() => initialsOf(this.profile()?.fullName || this.profile()?.email || '?'));

  constructor() {
    addIcons({
      sparklesOutline,
      gridOutline,
      peopleOutline,
      storefrontOutline,
      cubeOutline,
      mapOutline,
      cartOutline,
      walletOutline,
      funnelOutline,
      barChartOutline,
      settingsOutline,
      todayOutline,
      logOutOutline,
      locationOutline,
      ellipsisHorizontal,
    });
  }

  async openMenu(): Promise<void> {
    await this.menu.open();
  }

  async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/login', { replaceUrl: true });
  }
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}
