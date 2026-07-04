import { Component, type ErrorInfo, type ReactNode } from 'react';

import { Button, Text } from './index';
import { Icon } from './icons';

type ErrorBoundaryProps = {
  children: ReactNode;
};

type ErrorBoundaryState = {
  error?: Error;
};

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {};

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Xuanzhi UI crashed', error, info.componentStack);
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <main className="app-error-boundary" role="alert">
        <section className="app-error-card">
          <span className="app-error-icon">
            <Icon name="alert-triangle" />
          </span>
          <div>
            <Text strong>界面运行异常</Text>
            <Text type="secondary">
              当前页面遇到未处理错误。你可以刷新页面恢复，如果问题重复出现，请运行平台稳定性检测。
            </Text>
          </div>
          <div className="app-error-actions">
            <Button type="primary" onClick={() => window.location.reload()}>
              刷新页面
            </Button>
            <Button type="default" onClick={() => this.setState({ error: undefined })}>
              继续尝试
            </Button>
          </div>
        </section>
      </main>
    );
  }
}
