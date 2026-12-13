export type DialogProps = {
  titleHtml: HTMLElement | string;
  /**
   * @warning If true container will be removed after closing the dialog
   */
  isTemp?: boolean;
  /** Optional native action for dialogs with their own control set. */
  closeAction?: HTMLButtonElement;
};
