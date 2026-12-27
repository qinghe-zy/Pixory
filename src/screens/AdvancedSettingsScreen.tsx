import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { StorageAccessFramework } from 'expo-file-system/legacy';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppDialog } from '../components/AppDialog';
import { EditorialSectionHeader } from '../components/EditorialListChrome';
import { SettingsScaffold } from '../components/settings/SettingsScaffold';
import type { PixorySpace } from '../database';
import { colors, radius, shadows, spacing, typography } from '../design/tokens';
import { UidService } from '../services/uidService';

interface AdvancedSettingsScreenProps {
  space: PixorySpace;
  onBack: () => void;
}

export function AdvancedSettingsScreen({ space, onBack }: AdvancedSettingsScreenProps) {
  const [dialogState, setDialogState] = useState<{
    title: string;
    message: string;
    danger?: boolean;
  } | null>(null);

  async function handleExportIdentity() {
    try {
      await UidService.getUid();

      const permissions = await StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!permissions.granted) return;

      await UidService.exportIdentity(permissions.directoryUri);
      setDialogState({
        title: '凭证导出成功',
        message: '数字身份防伪凭证已保存至所选系统目录，请妥善保管该私钥文件。',
      });
    } catch (e: unknown) {
      setDialogState({
        title: '导出失败',
        message: e instanceof Error ? e.message : '无法导出身份凭证，请检查目录写入权限。',
        danger: true,
      });
    }
  }

  async function handleImportIdentity() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: false,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) return;

      const fileUri = result.assets[0].uri;
      const success = await UidService.importIdentity(fileUri);
      if (success) {
        setDialogState({
          title: '凭证载入成功',
          message: '防伪校验通过。建议重启应用以完整刷新本地身份标识。',
        });
      } else {
        setDialogState({
          title: '凭证校验未通过',
          message: '防伪验签失败，所选文件格式不匹配或已被篡改。',
          danger: true,
        });
      }
    } catch (e: unknown) {
      setDialogState({
        title: '载入失败',
        message: e instanceof Error ? e.message : '读取身份凭证失败。',
        danger: true,
      });
    }
  }

  return (
    <View style={styles.screenRoot}>
      <SettingsScaffold
        contentContainerStyle={styles.scrollContent}
        onBack={onBack}
        space={space}
        title="数字身份凭证"
      >
        {({ theme: backdropTheme }) => (
          <View style={styles.container}>
            <EditorialSectionHeader
              eyebrowColor={backdropTheme.eyebrowColor}
              first
              hairlineColor={backdropTheme.hairlineColor}
              showBottomHairline={false}
              title="数字身份凭证"
            />

            <View style={styles.paperCard}>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleExportIdentity()}
                style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              >
                <View style={styles.iconBox}>
                  <Ionicons color={colors.list.inkPrimary} name="id-card-outline" size={17} />
                </View>
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>导出数字身份凭证</Text>
                  <Text style={styles.rowSubtitle}>备份本机防伪私钥证明至外部安全目录</Text>
                </View>
                <Ionicons color={colors.list.inkMuted} name="chevron-forward" size={17} />
              </Pressable>

              <View style={styles.hairline} />

              <Pressable
                accessibilityRole="button"
                onPress={() => void handleImportIdentity()}
                style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              >
                <View style={styles.iconBox}>
                  <Ionicons color={colors.list.inkPrimary} name="download-outline" size={17} />
                </View>
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>载入数字身份凭证</Text>
                  <Text style={styles.rowSubtitle}>从已有私钥文件校验并恢复身份标识</Text>
                </View>
                <Ionicons color={colors.list.inkMuted} name="chevron-forward" size={17} />
              </Pressable>
            </View>
          </View>
        )}
      </SettingsScaffold>

      <AppDialog
        appearance="opaqueMonochrome"
        danger={dialogState?.danger}
        message={dialogState?.message}
        onClose={() => setDialogState(null)}
        onPrimary={() => setDialogState(null)}
        primaryLabel="确定"
        secondaryLabel={null}
        title={dialogState?.title ?? ''}
        visible={Boolean(dialogState)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 0,
    paddingBottom: spacing[8],
  },
  container: {
    gap: spacing[2],
    paddingTop: spacing[1],
  },
  paperCard: {
    backgroundColor: '#FCFBF8',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: spacing[4],
    overflow: 'hidden',
    ...shadows.xs,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
    minHeight: 58,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  rowPressed: {
    backgroundColor: colors.list.rowPressed,
  },
  iconBox: {
    alignItems: 'center',
    backgroundColor: colors.list.paperWarmIcon,
    borderRadius: radius.sm,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  rowCopy: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.list.inkPrimary,
    fontSize: 15,
  },
  rowSubtitle: {
    ...typography.textStyles.caption,
    color: colors.list.inkMuted,
    fontSize: 12,
  },
  hairline: {
    backgroundColor: colors.list.hairline,
    height: StyleSheet.hairlineWidth,
    marginLeft: 60,
  },
});
