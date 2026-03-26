"use client";

import { useRef } from "react";

import { saveLogSourceConfig } from "@/app/actions";
import { SubmitButton } from "@/components/submit-button";
import styles from "./source-config-modal.module.css";

type SourceConfigModalProps = {
  hasConfig: boolean;
  sourcePath: string;
};

export function SourceConfigModal({
  hasConfig,
  sourcePath,
}: SourceConfigModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const openDialog = () => {
    dialogRef.current?.showModal();
  };

  const closeDialog = () => {
    dialogRef.current?.close();
  };

  const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target === dialogRef.current) {
      closeDialog();
    }
  };

  const handleSave = async (formData: FormData) => {
    await saveLogSourceConfig(formData);
    closeDialog();
  };

  return (
    <>
      <button className={styles.triggerButton} onClick={openDialog} type="button">
        {hasConfig ? "编辑日志源" : "添加日志源"}
      </button>

      <dialog
        className={styles.dialog}
        onClick={handleBackdropClick}
        ref={dialogRef}
      >
        <div className={styles.panel}>
          <div className={styles.header}>
            <div>
              <h2>{hasConfig ? "编辑日志源" : "添加日志源"}</h2>
              <p>配置服务端本机日志目录，保存后会自动扫描并更新左侧目录树。</p>
            </div>
            <button
              aria-label="关闭弹窗"
              className={styles.closeButton}
              onClick={closeDialog}
              type="button"
            >
              关闭
            </button>
          </div>

          <p className={styles.tip}>
            如果日志目录发生变化，历史统计会被清空，保存后会立即重新扫描。
          </p>

          <form action={handleSave} className={styles.form}>
            <label className={styles.field}>
              <span>服务端本机日志目录</span>
              <input
                defaultValue={sourcePath}
                name="sourcePath"
                placeholder="/var/log/nginx"
                type="text"
              />
            </label>

            <div className={styles.actions}>
              <button
                className={styles.secondaryButton}
                onClick={closeDialog}
                type="button"
              >
                取消
              </button>
              <SubmitButton
                className={styles.primaryButton}
                label="保存并扫描"
                pendingLabel="保存并扫描中..."
              />
            </div>
          </form>
        </div>
      </dialog>
    </>
  );
}
