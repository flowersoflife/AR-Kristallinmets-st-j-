/** AR-näkymän päällä näkyvä käyttöliittymä (ohjeteksti ja Sulje-nappi). */
export class Overlay {
  readonly root: HTMLDivElement;
  private readonly msg: HTMLDivElement;
  readonly closeBtn: HTMLButtonElement;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'ar-overlay';
    this.msg = document.createElement('div');
    this.msg.className = 'ar-msg';
    this.closeBtn = document.createElement('button');
    this.closeBtn.className = 'ar-close';
    this.closeBtn.textContent = 'Sulje';
    this.root.append(this.msg, this.closeBtn);
    parent.append(this.root);
  }

  say(text: string): void {
    this.msg.textContent = text;
  }

  remove(): void {
    this.root.remove();
  }
}
