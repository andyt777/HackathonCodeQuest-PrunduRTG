import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';

import { currentDevice, validateEmail } from '@/account/device';
import { loginAccount, type AuthStage } from '@/account/flows.ts';
import { errorMessage, http } from '@/api/authClient';
import { ApiError } from '@/api/http.ts';
import { AuthProgress } from '@/components/AuthProgress';
import { Button } from '@/components/Button';
import { ErrorBanner, Field } from '@/components/forms';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

export default function LoginScreen() {
  const signIn = useSession((s) => s.signIn);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ stage: AuthStage; fraction: number } | null>(null);

  async function submit() {
    const err = validateEmail(email);
    setEmailError(err);
    if (err || !password) return;
    setFailure(null);
    setProgress({ stage: 'kdf', fraction: 0 });
    try {
      const device = await currentDevice();
      const { tokens, identity } = await loginAccount(
        http,
        { email: email.trim().toLowerCase(), password, device },
        (stage, fraction = 0) => setProgress({ stage, fraction }),
      );
      setPassword('');
      await signIn(tokens, identity);
    } catch (e) {
      // A wrong password fails at the server (auth key mismatch) before any decryption attempt.
      setFailure(e instanceof ApiError || e instanceof Error ? errorMessage(e) : 'Autentificare eșuată.');
      setProgress(null);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {progress ? (
          <AuthProgress stage={progress.stage} fraction={progress.fraction} />
        ) : (
          <>
            <ErrorBanner message={failure} />
            <Field
              label="EMAIL"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              error={emailError}
            />
            <Field label="PAROLĂ" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
            <Text style={styles.hint}>
              Pe un telefon nou, cheile tale private se recuperează din copia criptată de pe server, folosind parola.
            </Text>
            <Button label="Autentificare" onPress={() => void submit()} />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg },
  hint: { color: colors.textMuted, fontSize: typography.label, lineHeight: 16 },
});
