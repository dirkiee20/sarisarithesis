import './globals.css';
import { AuthProvider } from '@/lib/auth-context';

export const metadata = {
  title: 'RetailPro Admin',
  description: 'RetailPro admin console',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>
          {children}
        </AuthProvider>
      </body>
    </html>
  );
}
