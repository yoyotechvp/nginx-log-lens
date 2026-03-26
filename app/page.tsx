import Link from "next/link";
import { connection } from "next/server";

import { saveLogSourceConfig } from "@/app/actions";
import { AutoIncrementalScan } from "@/components/auto-incremental-scan";
import { SourceConfigModal } from "@/components/source-config-modal";
import { SubmitButton } from "@/components/submit-button";
import {
  formatDateTime,
  formatNumber,
  getDashboardData,
  getSourceTypeLabel,
  parseDashboardFilters,
  type DashboardFilters,
  type DashboardTrackedFile,
} from "@/lib/log-analytics";
import styles from "./page.module.css";

type HomeProps = {
  searchParams: Promise<{
    file?: string | string[];
    from?: string | string[];
    to?: string | string[];
    path?: string | string[];
    page?: string | string[];
  }>;
};

export default async function Home({ searchParams }: HomeProps) {
  await connection();

  const filters = parseDashboardFilters(await searchParams);
  const dashboard = await getDashboardData(filters);
  const sourcePath = dashboard.config.sourcePath ?? "";

  if (!sourcePath) {
    return (
      <div className={styles.page}>
        <main className={styles.setupShell}>
          <section className={`${styles.panel} ${styles.setupPanel}`}>
            <div className={styles.setupHeader}>
              <p className={styles.eyebrow}>Nginx Log Lens</p>
              <h1>配置日志数据源</h1>
              <p className={styles.setupText}>
                先填写服务端本机的 Nginx 日志目录。保存后系统会自动扫描并进入统计页面。
              </p>
            </div>

            <form action={saveLogSourceConfig} className={styles.setupForm}>
              <label className={styles.field}>
                <span>服务端本机日志目录</span>
                <input
                  defaultValue=""
                  name="sourcePath"
                  placeholder="/var/log/nginx"
                  type="text"
                />
              </label>

              <div className={styles.setupNotice}>
                <strong>说明</strong>
                <p>
                  当前仅支持目录模式。保存后会自动扫描目录中的 Nginx access
                  日志文件，并在左侧目录树中列出可分析文件。开发模式下，
                  Next.js 启动后会持续向项目内 `logs` 目录写入演示日志。
                </p>
              </div>

              <SubmitButton
                className={styles.primaryButton}
                label="保存并开始扫描"
                pendingLabel="保存并扫描中..."
              />
            </form>
          </section>
        </main>
      </div>
    );
  }

  const resetHref = buildDashboardHref(dashboard.filters, {
    from: "",
    to: "",
    pathFilter: "",
    page: 1,
  });
  const currentPageStart =
    dashboard.stats.uniqueApiCount === 0
      ? 0
      : (dashboard.stats.page - 1) * dashboard.stats.pageSize + 1;
  const currentPageEnd = Math.min(
    dashboard.stats.page * dashboard.stats.pageSize,
    dashboard.stats.uniqueApiCount,
  );
  const paginationPages = getPaginationPages(
    dashboard.stats.page,
    dashboard.stats.totalPages,
  );

  return (
    <div className={styles.page}>
      <main className={styles.shell}>
        <AutoIncrementalScan enabled={Boolean(sourcePath)} />

        <header className={styles.hero}>
          <h1>NGINX LOG LENS</h1>
        </header>

        <div className={styles.workspace}>
          <aside className={styles.sidebar}>
            <section className={`${styles.panel} ${styles.sidebarPanel}`}>
              <div className={styles.panelHeader}>
                <div>
                  <div className={styles.sidebarTitle}>
                    <h2>日志文件</h2>
                    <span className={styles.sidebarCountBadge}>
                      {formatNumber(dashboard.trackedFiles)}
                    </span>
                  </div>
                  <p>点击文件即可切换右侧统计。</p>
                </div>
              </div>

              <div className={styles.sidebarActions}>
                <SourceConfigModal
                  hasConfig={Boolean(sourcePath)}
                  sourcePath={sourcePath}
                />
              </div>

              <div className={styles.sidebarSummary}>
                <div className={styles.sidebarSummaryHeader}>
                  <strong>{getSourceTypeLabel()}</strong>
                  <span>{formatDateTime(dashboard.config.lastScanAt)}</span>
                </div>
                <code className={styles.sidebarCode}>{sourcePath}</code>
                <p className={styles.sidebarSummaryText}>
                  {dashboard.config.lastScanMessage ?? "尚未执行扫描。"}
                </p>
              </div>

              {dashboard.trackedFileRows.length === 0 ? (
                <div className={styles.emptyState}>
                  <h3>当前没有匹配到可扫描文件</h3>
                  <p>
                    {dashboard.trackedFilesMessage ??
                      "请检查日志路径是否正确，或目录下是否存在可解析的 Nginx access 日志文件。"}
                  </p>
                </div>
              ) : (
                <nav className={styles.fileList}>
                  {renderFileList(
                    dashboard.trackedFileRows,
                    dashboard.filters,
                    dashboard.selectedFilePath,
                  )}
                </nav>
              )}
            </section>
          </aside>

          <div className={styles.content}>
            <section className={styles.metrics}>
              <article className={styles.metricCard}>
                <span>选中文件总日志</span>
                <strong>{formatNumber(dashboard.selectedFileTotalEntries)}</strong>
              </article>
              <article className={styles.metricCard}>
                <span>当前筛选命中</span>
                <strong>{formatNumber(dashboard.stats.totalHits)}</strong>
              </article>
              <article className={styles.metricCard}>
                <span>API 路径数</span>
                <strong>{formatNumber(dashboard.stats.uniqueApiCount)}</strong>
              </article>
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <div>
                  <h2>查询条件</h2>
                  <p>时间按服务器时区解析，URL 统计时会自动去掉 query 参数。</p>
                </div>
              </div>

              <form className={styles.filterGrid} method="get">
                {dashboard.selectedFilePath ? (
                  <input
                    name="file"
                    type="hidden"
                    value={dashboard.selectedFilePath}
                  />
                ) : null}
                <input name="page" type="hidden" value="1" />

                <label className={styles.field}>
                  <span>开始时间</span>
                  <input
                    defaultValue={dashboard.filters.from}
                    name="from"
                    type="datetime-local"
                  />
                </label>

                <label className={styles.field}>
                  <span>结束时间</span>
                  <input
                    defaultValue={dashboard.filters.to}
                    name="to"
                    type="datetime-local"
                  />
                </label>

                <label className={styles.field}>
                  <span>API 路径过滤</span>
                  <input
                    defaultValue={dashboard.filters.pathFilter}
                    name="path"
                    placeholder="/api/user"
                    type="text"
                  />
                </label>

                <div className={`${styles.actionRow} ${styles.filterActions}`}>
                  <button className={styles.primaryButton} type="submit">
                    查询统计
                  </button>
                  <Link className={styles.linkButton} href={resetHref}>
                    重置筛选
                  </Link>
                </div>
              </form>
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <div>
                  <h2>API 统计</h2>
                  <p>
                    {dashboard.selectedFile
                      ? `当前展示的是 ${dashboard.selectedFile.fileName} 的接口调用统计，共 ${formatNumber(dashboard.stats.uniqueApiCount)} 个 API，按调用次数倒序。`
                      : `展示当前筛选条件下的全部 API 统计，共 ${formatNumber(dashboard.stats.uniqueApiCount)} 个 API，按调用次数倒序。`}
                  </p>
                </div>
                <div className={styles.summaryPill}>
                  第 {formatNumber(dashboard.stats.page)} /{" "}
                  {formatNumber(dashboard.stats.totalPages)} 页
                </div>
              </div>

              {dashboard.stats.statusSummary.length > 0 ? (
                <div className={styles.statusSummary}>
                  {dashboard.stats.statusSummary.map((item) => (
                    <span className={styles.statusChip} key={item.statusCode}>
                      {item.statusCode}: {formatNumber(item.count)}
                    </span>
                  ))}
                </div>
              ) : null}

              {dashboard.stats.rows.length === 0 ? (
                <div className={styles.emptyState}>
                  <h3>暂时没有可展示的数据</h3>
                  <p>先保存日志目录完成自动扫描，再按时间或 API 路径过滤查看结果。</p>
                </div>
              ) : (
                <div className={styles.tableSection}>
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>API 路径</th>
                          <th>调用次数</th>
                          <th>状态码分布</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dashboard.stats.rows.map((row) => (
                          <tr key={row.path}>
                            <td>
                              <code>{row.path}</code>
                            </td>
                            <td>{formatNumber(row.count)}</td>
                            <td>
                              <div className={styles.statusList}>
                                {row.statuses.map((status) => (
                                  <span
                                    className={styles.statusChip}
                                    key={status.statusCode}
                                  >
                                    {status.statusCode}: {formatNumber(status.count)}
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className={styles.pagination}>
                    <p className={styles.paginationInfo}>
                      当前显示第 {formatNumber(currentPageStart)}-
                      {formatNumber(currentPageEnd)} 项，共{" "}
                      {formatNumber(dashboard.stats.uniqueApiCount)} 个 API
                    </p>
                    <div className={styles.paginationControls}>
                      {dashboard.stats.page > 1 ? (
                        <Link
                          className={styles.pageLink}
                          href={buildDashboardHref(dashboard.filters, {
                            page: dashboard.stats.page - 1,
                          })}
                          scroll={false}
                        >
                          上一页
                        </Link>
                      ) : (
                        <span
                          className={`${styles.pageLink} ${styles.pageLinkDisabled}`}
                        >
                          上一页
                        </span>
                      )}

                      {paginationPages.map((pageNumber) => (
                        <Link
                          aria-current={
                            pageNumber === dashboard.stats.page ? "page" : undefined
                          }
                          className={`${styles.pageLink} ${
                            pageNumber === dashboard.stats.page
                              ? styles.pageLinkActive
                              : ""
                          }`}
                          href={buildDashboardHref(dashboard.filters, {
                            page: pageNumber,
                          })}
                          key={pageNumber}
                          scroll={false}
                        >
                          {formatNumber(pageNumber)}
                        </Link>
                      ))}

                      {dashboard.stats.page < dashboard.stats.totalPages ? (
                        <Link
                          className={styles.pageLink}
                          href={buildDashboardHref(dashboard.filters, {
                            page: dashboard.stats.page + 1,
                          })}
                          scroll={false}
                        >
                          下一页
                        </Link>
                      ) : (
                        <span
                          className={`${styles.pageLink} ${styles.pageLinkDisabled}`}
                        >
                          下一页
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}

function buildDashboardHref(
  filters: DashboardFilters,
  overrides: Partial<DashboardFilters> = {},
) {
  const nextFilters = {
    ...filters,
    ...overrides,
  };
  const params = new URLSearchParams();

  if (nextFilters.filePath) {
    params.set("file", nextFilters.filePath);
  }

  if (nextFilters.from) {
    params.set("from", nextFilters.from);
  }

  if (nextFilters.to) {
    params.set("to", nextFilters.to);
  }

  if (nextFilters.pathFilter) {
    params.set("path", nextFilters.pathFilter);
  }

  if (nextFilters.page > 1) {
    params.set("page", String(nextFilters.page));
  }

  const query = params.toString();
  return query ? `/?${query}` : "/";
}

function renderFileList(
  files: DashboardTrackedFile[],
  filters: DashboardFilters,
  selectedFilePath: string | null,
): React.JSX.Element {
  return (
    <ul className={styles.fileListItems}>
      {files.map((file) => {
        const isActive = file.filePath === selectedFilePath;

        return (
          <li className={styles.fileListItem} key={file.filePath}>
            <Link
              className={`${styles.fileLink} ${isActive ? styles.fileLinkActive : ""}`}
              href={buildDashboardHref(filters, {
                filePath: file.filePath,
                page: 1,
              })}
              scroll={false}
            >
              <div className={styles.fileLinkMain}>
                <span className={styles.fileLinkName}>{file.fileName}</span>
                <span className={styles.fileLinkPath}>{file.relativePath}</span>
              </div>
              <span className={styles.fileLinkCount}>
                {formatNumber(file.entryCount)}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function getPaginationPages(currentPage: number, totalPages: number) {
  const maxVisiblePages = 5;
  const startPage = Math.max(
    1,
    Math.min(currentPage - 2, totalPages - maxVisiblePages + 1),
  );
  const endPage = Math.min(totalPages, startPage + maxVisiblePages - 1);

  return Array.from(
    { length: endPage - startPage + 1 },
    (_, index) => startPage + index,
  );
}
